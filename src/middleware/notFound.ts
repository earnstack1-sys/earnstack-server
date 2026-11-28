import type { RequestHandler } from "express";

export const notFound: RequestHandler = (req, res) => {
  const code = "NOT_FOUND";
  const message = "We couldn't find the page or record you requested. Check the link and try again.";
  res.status(404).json({
    success: false,
    code,
    message,
    requestId: req.requestId,
    error: {
      code,
      message,
      requestId: req.requestId,
    },
  });
};
