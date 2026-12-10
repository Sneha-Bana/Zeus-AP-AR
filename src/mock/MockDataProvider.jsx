import { useEffect, useState } from "react";
import { registerExecutor } from "../lib/api";
import { handle } from "./router";
import { loadDb, saveDb } from "./storage";

/**
 * Owns the demo database in React state and answers every `api` call from it.
 * Changes are written to localStorage so they survive a page refresh.
 */
export default function MockDataProvider({ children }) {
  const [initial] = useState(loadDb);
  const [db, setDb] = useState(initial);
  const [store] = useState(() => {
    const s = { db: initial };
    registerExecutor((method, path, body, username) => {
      const { result, db: next } = handle(s.db, method, path, body, username);
      if (next) {
        s.db = next;
        setDb(next);
      }
      return result;
    });
    return s;
  });

  useEffect(() => {
    saveDb(db);
  }, [db, store]);

  return children;
}
