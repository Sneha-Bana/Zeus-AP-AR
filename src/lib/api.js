// Data access used by every page. It keeps the original call shape (api.get("/tickets?...")) but is
// served entirely in the browser by the mock data store - there are no network requests.
import { getUser } from "./session";

let executor = null;

/** Called by MockDataProvider so requests are answered from its React state. */
export function registerExecutor(fn) {
  executor = fn;
}

function req(method, path, body) {
  return new Promise((resolve, reject) => {
    if (!executor) {
      reject(new Error("Mock data store is not ready"));
      return;
    }
    try {
      resolve(executor(method, path, body, getUser()));
    } catch (e) {
      reject(e);
    }
  });
}

export const api = {
  get: (p) => req("GET", p),
  post: (p, b = {}) => req("POST", p, b),
  patch: (p, b) => req("PATCH", p, b),
};
