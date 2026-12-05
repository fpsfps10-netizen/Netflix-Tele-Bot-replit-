import { Router, type IRouter } from "express";
import healthRouter from "./health";
import botRouter from "./bot";
import subscribersRouter from "./subscribers";
import suppliersRouter from "./suppliers";
import netflixAccountsRouter from "./netflix-accounts";
import customerPortalRouter from "./customer-portal";
import resellerPortalRouter from "./reseller-portal";

const router: IRouter = Router();

router.use(healthRouter);
router.use(botRouter);
router.use(subscribersRouter);
router.use(suppliersRouter);
router.use(netflixAccountsRouter);
router.use(customerPortalRouter);
router.use(resellerPortalRouter);

export default router;
