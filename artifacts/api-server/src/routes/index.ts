import { Router, type IRouter } from "express";
import healthRouter       from "./health.js";
import callsRouter        from "./calls.js";
import authRouter         from "./auth.js";
import userRouter         from "./user.js";
import emergencyRouter    from "./emergency.js";
import interpretersRouter from "./interpreters.js";
import bookingsRouter     from "./bookings.js";

const router: IRouter = Router();

router.use(healthRouter);
router.use('/auth',         authRouter);
router.use('/calls',        callsRouter);
router.use('/user',         userRouter);
router.use('/emergency',    emergencyRouter);
router.use('/interpreters', interpretersRouter);
router.use('/bookings',     bookingsRouter);

export default router;
