import { Router, type IRouter } from "express";
import healthRouter from "./health";
import botRouter from "./bot";
import subscribersRouter from "./subscribers";

const router: IRouter = Router();

router.use(healthRouter);
router.use(botRouter);
router.use(subscribersRouter);

export default router;
