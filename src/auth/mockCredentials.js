// DEMO ONLY: static sign-in data for the front-end mock. There is no authentication backend yet.
// Profiles (name, email, roles) come from the same users.json the rest of the app uses; this file only
// adds a password per account. Replace authService.js with real API calls and delete this file.
import users from "../mock/data/users.json";

/** Every demo account uses this password unless it was changed through "Forgot password". */
export const DEMO_PASSWORD = "Demo@123";

export const DEMO_ACCOUNTS = users.map((u) => ({
  username: u.username,
  email: u.email,
  name: u.name,
  roles: u.roles,
  password: DEMO_PASSWORD,
}));

/** Accounts shown on the sign-in page, one per role, so each permission level is easy to try. */
export const FEATURED_USERNAMES = ["psharma", "sgarcia", "mreyes", "aadmin", "mlee"];
