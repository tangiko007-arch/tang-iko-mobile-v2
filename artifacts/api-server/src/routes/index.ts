import { Router, type IRouter } from "express";
import healthRouter from "./health";
import callsRouter  from "./calls";
import authRouter   from "./auth";

const router: IRouter = Router();

router.use(healthRouter);
router.use('/auth',  authRouter);
router.use('/calls', callsRouter);

export default router;
