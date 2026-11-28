process.env.NODE_ENV ??= "production";

import("./dist/server.js")
  .then(() => {
    console.log("Earnstack API started successfully.");
  })
  .catch((error) => {
    console.error("Earnstack API startup failed:", error);
    process.exit(1);
  });
