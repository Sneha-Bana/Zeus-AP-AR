import { createContext } from "react";

// session: the signed-in session ({ user, remember, issuedAt, expiresAt }) or null.
export const AuthContext = createContext({
  session: null,
  signedOut: false,
  login: async () => {},
  logout: async () => {},
  switchUser: () => {},
});
