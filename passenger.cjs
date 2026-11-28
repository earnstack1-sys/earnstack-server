"use strict";

process.env.NODE_ENV ??= "production";

import("./dist/server.js")
  .then(() => {
    console.log("EarnStack server started successfully.");
  })
  .catch((error) => {
    console.error("Failed to start EarnStack:", error);
    process.exit(1);
  });
