import * as Express from 'express';
import {
  logger,
  Middlewares,
  Service,
  ServiceError,
  URLUtils
} from '@bayle/common';
import axios from 'axios';
import cors from 'cors';
import { createProxyMiddleware } from 'http-proxy-middleware';
import helmet from 'helmet';
import { IncomingMessage } from 'http';

// authenticated API responses must never be cached by browsers or proxies
const noStoreOnProxyRes = (proxyRes: IncomingMessage) => {
  proxyRes.headers['cache-control'] = 'no-store';
};

// Assembles the gateway on the express application: security headers, health
// check, frontends, CORS and the service proxies, in that order.
export async function onStartUp(application: Express.Application) {
  application.use(
    helmet({
      // the frontends rely on inline scripts/styles; a CSP set here for the
      // whole domain would break them
      contentSecurityPolicy: false
    })
  );
  exposeHealthCheck(application);
  exposeFrontends(application);
  configureCORS(application);
  exposeServices(application);
}

function configureCORS(application: Express.Application) {
  const config = Service.getInstance().envConfig.getValues();
  if (config.CORS_ENABLED && (config.DOMAIN_URL || config.APP_DOMAIN)) {
    let domain = config.APP_DOMAIN;
    if (config.DOMAIN_URL) {
      domain = URLUtils.destructUrl(config.DOMAIN_URL).domain;
    }
    // escaped: each dot of the domain would otherwise match any character,
    // and a lookalike domain (mre-example.com for mre.example.com) pass
    const escapedDomain = String(domain).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const corsOptions = {
      origin: new RegExp(`^https?://(.*\\.)?${escapedDomain}$`),
      methods: 'GET,POST,PUT,PATCH,DELETE',
      allowedHeaders:
        //',If-Modified-Since,Range, DNT',
        'Origin,User-Agent,X-Requested-With,Cache-Control,Content-Type,Accept,Authorization,organizationId,timeout',
      credentials: true
    };

    application.use('/api', cors(corsOptions));
    application.use('/tenantapi', cors(corsOptions));
  }
}

function exposeFrontends(application: Express.Application) {
  const config = Service.getInstance().envConfig.getValues();
  if (config.EXPOSE_FRONTENDS) {
    if (!config.LANDLORD_BASE_PATH) {
      throw new Error('LANDLORD_BASE_PATH is not defined');
    }
    application.use(
      config.LANDLORD_BASE_PATH,
      createProxyMiddleware({
        target: config.LANDLORD_FRONTEND_URL,
        ws: true
      })
    );

    if (!config.TENANT_BASE_PATH) {
      throw new Error('TENANT_BASE_PATH is not defined');
    }
    application.use(
      config.TENANT_BASE_PATH,
      createProxyMiddleware({
        target: config.TENANT_FRONTEND_URL,
        ws: true
      })
    );
  }
}

function exposeServices(application: Express.Application) {
  const config = Service.getInstance().envConfig.getValues();
  application.use(
    '/api/v2/authenticator',
    createProxyMiddleware({
      target: config.AUTHENTICATOR_URL,
      pathRewrite: { '^/api/v2/authenticator': '' },
      // forward the client IP so the authenticator can rate-limit per client
      xfwd: true,
      onProxyRes: noStoreOnProxyRes
    })
  );

  application.use(
    '/api/v2/documents',
    createProxyMiddleware({
      target: config.PDFGENERATOR_URL,
      pathRewrite: { '^/api/v2': '' },
      onProxyRes: noStoreOnProxyRes
    })
  );

  application.use(
    '/api/v2/templates',
    createProxyMiddleware({
      target: config.PDFGENERATOR_URL,
      pathRewrite: { '^/api/v2': '' },
      onProxyRes: noStoreOnProxyRes
    })
  );

  application.use(
    '/api/v2',
    createProxyMiddleware({
      target: config.API_URL,
      pathRewrite: { '^/api/v2': '' },
      onProxyRes: noStoreOnProxyRes
    })
  );

  application.use(
    '/tenantapi',
    createProxyMiddleware({
      target: config.TENANTAPI_URL,
      pathRewrite: { '^/tenantapi': '' },
      onProxyRes: noStoreOnProxyRes
    })
  );

  // Do not expose reset api on Prod
  if (!config.PRODUCTION) {
    application.use(
      '/api/reset',
      createProxyMiddleware({
        target: config.RESETSERVICE_URL,
        pathRewrite: { '^/api': '' }
      })
    );
  }
}

function exposeHealthCheck(application: Express.Application) {
  application.get(
    '/health',
    Middlewares.asyncWrapper(async (req, res) => {
      const config = Service.getInstance().envConfig.getValues();

      const serviceEndpoints = [
        config.AUTHENTICATOR_URL,
        config.API_URL,
        config.TENANTAPI_URL,
        config.PDFGENERATOR_URL,
        config.EMAILER_URL
      ];

      if (!config.PRODUCTION) {
        serviceEndpoints.push(config.RESETSERVICE_URL);
      }

      const notDefinedEnpoints = serviceEndpoints.filter(
        (endpoint) => !endpoint
      );
      if (notDefinedEnpoints.length) {
        throw new ServiceError(
          `${notDefinedEnpoints.join(', ')} env ${
            notDefinedEnpoints.length > 1 ? 'are' : 'is'
          } not defined`,
          500
        );
      }

      const endpoints = serviceEndpoints.map((endpoint) => {
        const url = new URL(endpoint as string);
        return `${url.origin}/health`;
      });

      if (config.EXPOSE_FRONTENDS) {
        if (!config.LANDLORD_BASE_PATH || !config.TENANT_BASE_PATH) {
          throw new ServiceError(
            'LANDLORD_BASE_PATH or TENANT_BASE_PATH env is not defined',
            500
          );
        }
        endpoints.push(
          `${config.LANDLORD_FRONTEND_URL}${config.LANDLORD_BASE_PATH}/health`
        );
        endpoints.push(
          `${config.TENANT_FRONTEND_URL}${config.TENANT_BASE_PATH}/health`
        );
      }

      const results = await Promise.all(
        endpoints.map(async (endpoint) => {
          try {
            const response = await axios.get(endpoint);
            return { status: response.status };
          } catch (error) {
            return { status: 500, error };
          }
        })
      );
      results.forEach((result, index) => {
        if (result.status !== 200) {
          logger.error(
            `${result.status} GET ${endpoints[index]}\n\t${result.error}`
          );
        } else {
          logger.info(`${result.status} GET ${endpoints[index]}`);
        }
      });
      if (results.some((result) => result.status !== 200)) {
        throw new ServiceError('Some services are down', 500);
      }

      res.status(200).send('OK');
    })
  );
}
