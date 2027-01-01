/// <reference lib="webworker" />
import { createWorkerSession } from "./worker-session";
const session = createWorkerSession(self as unknown as DedicatedWorkerGlobalScope);
session.start();
