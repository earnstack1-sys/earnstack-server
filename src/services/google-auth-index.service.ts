import { GoogleAuthFlow } from "../models/GoogleAuthFlow.js";
import { User } from "../models/User.js";

export async function ensureGoogleAuthIndexes(): Promise<void> {
  await Promise.all([
    User.collection.createIndex({ googleSubject: 1 }, { unique: true, sparse: true }),
    GoogleAuthFlow.createIndexes(),
  ]);
}
