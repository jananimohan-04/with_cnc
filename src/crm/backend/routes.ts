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
import { scoringRoutes } from './scoring';
import { webFormRoutes } from './webForms';
import { customerPortalRoutes } from './customerPortal';
import { conversionRoutes } from './conversions';
import { insightRoutes } from './insights';
import { quoteRoutes } from './quotes';

export const routes: Route[] = [
  ...accountRoutes,
  ...scoringRoutes, // before leadRoutes: /leads/hot is not a lead id
  ...leadRoutes,
  ...googleSheetRoutes,
  ...followUpRoutes,
  ...notificationRoutes,
  ...analyticsRoutes,
  ...insightRoutes,
  ...integrationRoutes,
  ...socialHubRoutes,
  ...additionalChannelRoutes,
  ...myDayRoutes,
  ...reportRoutes,
  ...crmSettingsRoutes,
  ...webFormRoutes,
  ...customerPortalRoutes,
  ...conversionRoutes,
  ...quoteRoutes,
];
