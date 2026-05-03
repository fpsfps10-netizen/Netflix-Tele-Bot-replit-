import { Router, type IRouter } from "express";
import healthRouter from "./health";
import botRouter from "./bot";
import subscribersRouter from "./subscribers";
import suppliersRouter from "./suppliers";

const router: IRouter = Router();

router.use(healthRouter);
router.use(botRouter);
router.use(subscribersRouter);
router.use(suppliersRouter);

export default router;
