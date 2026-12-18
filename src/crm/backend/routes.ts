// Every route the Leads CRM pages call, in match order (first match wins: specific paths before :params).
import type { Route } from './core';
import { accountRoutes } from './account';
import { leadRoutes } from './leads';
import { googleSheetRoutes } from './googleSheets';
import { followUpRoutes } from './followUps';
import { notificationRoutes } from './notifications';
import { analyticsRoutes } from './analytics';
import { integrationRoutes } from './integrations';
import { socialHubRoutes } from './socialhub';
import { additionalChannelRoutes } from '../integrations/additional/routes';
import { myDayRoutes } from './myDay';
import { reportRoutes } from './reports';
import { crmSettingsRoutes } from './crmSettings';

export const routes: Route[] = [
  ...accountRoutes,
  ...leadRoutes,
  ...googleSheetRoutes,
  ...followUpRoutes,
  ...notificationRoutes,
  ...analyticsRoutes,
  ...integrationRoutes,
  ...socialHubRoutes,
  ...additionalChannelRoutes,
  ...myDayRoutes,
  ...reportRoutes,
  ...crmSettingsRoutes,
];
