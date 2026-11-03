import { Middlewares, Service } from '@bayle/common';
import documents from './documents.js';
import express from 'express';
import templates from './templates.js';

export default function () {
  const apiRoutes = express.Router('/pdfgenerator');
  apiRoutes.use(
    Middlewares.needAccessToken(
      Service.getInstance().envConfig.getValues().ACCESS_TOKEN_SECRET
    ),
    Middlewares.checkOrganization()
  );
  // checkOrganization lets tenant cookie sessions through without resolving
  // req.realm: templates are for landlord members only, documents handle the
  // tenant case themselves (invoice download from the tenant portal)
  apiRoutes.use(
    '/templates',
    Middlewares.notRoles(['tenant']),
    (req, res, next) => (req.realm ? next() : res.sendStatus(404)),
    templates()
  );
  apiRoutes.use('/documents', documents());

  const routes = express.Router();
  routes.use('/pdfgenerator', apiRoutes);
  return routes;
}
