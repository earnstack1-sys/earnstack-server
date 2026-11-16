import type { RequestHandler } from "express";
import mongoose from "mongoose";

export const getHealth: RequestHandler = (_req, res) => {
  res.status(200).json({ data: { status: "ok", service: "earnstack-api" } });
};

export const getReadiness: RequestHandler = (_req, res) => {
  const databaseReady = mongoose.connection.readyState === 1;
  res.status(databaseReady ? 200 : 503).json({
    data: {
      status: databaseReady ? "ready" : "not_ready",
      checks: { database: databaseReady ? "connected" : "disconnected" },
    },
  });
};
