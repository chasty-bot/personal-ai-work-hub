// Stage E4-2: the administrator-only action on a run whose result is not known. Kept in its own
// interface so the analysis workflow cannot reach it. Interface only; the real adapter is E4-3.

export interface AdminAgentRunRepository {
  /**
   * `adminAuthUserId` must come from the verified session. The database checks the admin role
   * again and refuses anyone else with SQLSTATE 42501.
   */
  resolveUnknownAgentRun(params: {
    runId: string;
    adminAuthUserId: string;
    resolutionStatus: "no_charge_confirmed" | "charged_confirmed";
    /** 10..500 characters. */
    resolutionReason: string;
  }): Promise<boolean>;
}
