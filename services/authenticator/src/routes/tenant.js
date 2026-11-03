import {
  Collections,
  logger,
  Middlewares,
  Service,
  ServiceError
} from '@bayle/common';
import { authRateLimiter } from '../ratelimiter.js';
import axios from 'axios';
import { customAlphabet } from 'nanoid';
import express from 'express';
import jwt from 'jsonwebtoken';

const nanoid = customAlphabet('0123456789', 6);
const OTP_LIFETIME = 5 * 60; // 5m
const OTP_MAX_ATTEMPTS = 5;

export default function () {
  const {
    EMAILER_URL,
    ACCESS_TOKEN_SECRET,
    TOKEN_COOKIE_ATTRIBUTES,
    PRODUCTION
  } = Service.getInstance().envConfig.getValues();
  const tenantRouter = express.Router();

  tenantRouter.post(
    '/signin',
    authRateLimiter,
    Middlewares.asyncWrapper(async (req, res) => {
      let { email } = req.body;
      email = email?.trim().toLowerCase();
      if (!email) {
        logger.error('missing email field');
        throw new ServiceError('missing fields', 422);
      }

      if (email.includes(';') || email.includes('=')) {
        // ; and = are needed as separators in the redis payload
        logger.error('email contains unsupported characters');
        throw new ServiceError('unsupported email', 422);
      }

      const tenants = await Collections.Tenant.find({
        'contacts.email': email
      });
      if (!tenants.length) {
        logger.info(`login failed for ${email} tenant not found`);
        return res.sendStatus(204);
      }

      // the OTP is bound to the email it was requested for: one pending
      // code per email, capped attempts, expiring with the redis key
      const otp = nanoid();
      const createdAt = new Date().getTime();
      const expiresAt = createdAt + OTP_LIFETIME * 1000;
      await Service.getInstance().redisClient.set(
        `otp:${email}`,
        JSON.stringify({
          otp,
          createdAt,
          expiresAt,
          remainingAttempts: OTP_MAX_ATTEMPTS
        }),
        { EX: OTP_LIFETIME }
      );

      logger.debug(
        `create a new OTP for email ${email} and domain ${req.hostname}`
      );

      // send email
      await axios.post(
        `${EMAILER_URL}/otp`,
        {
          templateName: 'otp',
          recordId: email,
          params: {
            otp
          }
        },
        {
          headers: {
            'Accept-Language': req.rawLocale.code
          }
        }
      );

      // always return 204 to avoid email enumeration
      res.sendStatus(204);
    })
  );

  tenantRouter.delete(
    '/signout',
    Middlewares.asyncWrapper(async (req, res) => {
      const sessionToken = req.cookies.sessionToken;
      logger.debug('remove the session token');
      if (!sessionToken) {
        return res.sendStatus(204);
      }

      await Service.getInstance().redisClient.del(sessionToken);
      res.clearCookie('sessionToken', TOKEN_COOKIE_ATTRIBUTES);
      res.sendStatus(204);
    })
  );

  tenantRouter.get(
    '/signedin',
    authRateLimiter,
    Middlewares.asyncWrapper(async (req, res) => {
      const { otp } = req.query;
      const email = req.query.email?.trim().toLowerCase();
      if (!otp || !email) {
        throw new ServiceError('invalid otp', 401);
      }

      const otpKey = `otp:${email}`;
      const rawPayload = await Service.getInstance().redisClient.get(otpKey);
      if (!rawPayload) {
        logger.info(`no pending OTP for ${email}`);
        throw new ServiceError('invalid otp', 401);
      }

      let payload;
      try {
        payload = JSON.parse(rawPayload);
      } catch {
        await Service.getInstance().redisClient.del(otpKey);
        throw new ServiceError('invalid otp', 401);
      }

      const now = new Date().getTime();
      if (now > (Number(payload.expiresAt) || 0)) {
        await Service.getInstance().redisClient.del(otpKey);
        logger.debug(`the OTP of ${email} has expired`);
        throw new ServiceError('invalid otp', 401);
      }

      if (payload.otp !== otp) {
        const remainingAttempts = (Number(payload.remainingAttempts) || 1) - 1;
        if (remainingAttempts <= 0) {
          await Service.getInstance().redisClient.del(otpKey);
          logger.warn(`too many invalid OTP attempts for ${email}`);
        } else {
          await Service.getInstance().redisClient.set(
            otpKey,
            JSON.stringify({ ...payload, remainingAttempts }),
            { KEEPTTL: true }
          );
        }
        throw new ServiceError('invalid otp', 401);
      }

      await Service.getInstance().redisClient.del(otpKey);

      const account = { email, role: 'tenant' };
      const sessionToken = jwt.sign({ account }, ACCESS_TOKEN_SECRET, {
        expiresIn: PRODUCTION ? '30m' : '12h'
      });
      await Service.getInstance().redisClient.set(sessionToken, email, {
        EX: PRODUCTION ? 30 * 60 : 12 * 60 * 60
      });
      // the httpOnly cookie is the only transport of the session token
      res.cookie('sessionToken', sessionToken, TOKEN_COOKIE_ATTRIBUTES);
      res.sendStatus(204);
    })
  );

  tenantRouter.get(
    '/session',
    Middlewares.asyncWrapper(async (req, res) => {
      const sessionToken = req.cookies.sessionToken;
      if (!sessionToken) {
        throw new ServiceError('invalid token', 401);
      }

      const email = await Service.getInstance().redisClient.get(sessionToken);
      if (!email) {
        logger.info('no email found for the session token');
        throw new ServiceError('invalid token', 401);
      }

      try {
        jwt.verify(sessionToken, ACCESS_TOKEN_SECRET);
      } catch (error) {
        throw new ServiceError(error, 401);
      }

      return res.json({ email });
    })
  );

  return tenantRouter;
}
