import { createContext, useContext } from 'react';

/**
 * Session facts for the forum plus the "sign in to join the discussion"
 * gate. `requireAuth()` returns true when signed in, otherwise opens the
 * prompt and returns false, so every interaction starts with
 * `if (!requireAuth()) return;`. The server stays the authority: this only
 * decides what to offer, never what is allowed.
 */
export const ForumAuthContext = createContext({
  user: null,
  isAuthed: false,
  requireAuth: () => true,
  notifyError: () => {},
  openReport: () => {},
});

export const useForumAuth = () => useContext(ForumAuthContext);
