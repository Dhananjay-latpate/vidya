import { Router } from "express";
import { getBrand } from "../config/brand.js";

const router = Router();

router.get("/", (req, res) => {
  res.json(getBrand());
});

export default router;