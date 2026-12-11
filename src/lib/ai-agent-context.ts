// Stage E4-2: what the analysis workflow needs to know about the signed-in person and the data
// to analyse. Interface only: the real provider (session, database, `loadAnalysisData`) is E4-3.
import type { AnalysisSnapshot } from "./ai-snapshot";

export interface AnalysisTaskMapping {
  task_code: string;
  task_id: string;
  /** The exact string the database returned; never passed through a JS `Date`. */
  task_updated_at: string;
}

/** Everything here is made on the server for one person; nothing in it comes from the browser. */
export interface AnalysisContext {
  /** The id from the verified sign-in session (`users.auth_user_id`). */
  authUserId: string;
  /** `users.id` of that person. Never sent to AI. */
  internalUserId: string;
  /** Never sent to AI. */
  userName: string;
  /** Companies of the tasks in the snapshot, read with the person's own access. */
  companyIds: string[];
  snapshot: AnalysisSnapshot;
  taskMappings: AnalysisTaskMapping[];
  /** Used only to check text; never sent. */
  knownNames: string[];
}

export interface AnalysisContextProvider {
  /** `authUserId` must come from the verified session, never from a request body. */
  getContext(authUserId: string): Promise<AnalysisContext>;
}

/** No signed-in session. */
export class UnauthorizedError extends Error {
  constructor() {
    super("尚未登入");
    this.name = "UnauthorizedError";
  }
}

/** The session did not give a usable user id. */
export class InvalidSessionError extends Error {
  constructor() {
    super("登入狀態無效，請重新登入");
    this.name = "InvalidSessionError";
  }
}

/** The person is not an active member. */
export class UserInactiveError extends Error {
  constructor() {
    super("帳號未啟用，無法執行分析");
    this.name = "UserInactiveError";
  }
}
