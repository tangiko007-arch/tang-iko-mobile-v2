import { Router, type IRouter } from "express";
import healthRouter    from "./health.js";
import callsRouter     from "./calls.js";
import authRouter      from "./auth.js";
import userRouter      from "./user.js";
import emergencyRouter from "./emergency.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use('/auth',      authRouter);
router.use('/calls',     callsRouter);
router.use('/user',      userRouter);
router.use('/emergency', emergencyRouter);

export default router;
