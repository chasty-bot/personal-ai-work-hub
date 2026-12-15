export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      agent_logs: {
        Row: {
          action: string
          actor_id: string | null
          actor_name: string
          agent_run_id: string | null
          company_id: string
          created_at: string
          id: string
          result: string
          suggestion_id: string | null
          task_id: string | null
          title: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_name: string
          agent_run_id?: string | null
          company_id: string
          created_at?: string
          id?: string
          result: string
          suggestion_id?: string | null
          task_id?: string | null
          title: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_name?: string
          agent_run_id?: string | null
          company_id?: string
          created_at?: string
          id?: string
          result?: string
          suggestion_id?: string | null
          task_id?: string | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_logs_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_logs_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_logs_suggestion_id_fkey"
            columns: ["suggestion_id"]
            isOneToOne: false
            referencedRelation: "ai_suggestions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_logs_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_run_companies: {
        Row: {
          agent_run_id: string
          company_id: string
        }
        ComputedFields: never
        Insert: {
          agent_run_id: string
          company_id: string
        }
        Update: {
          agent_run_id?: string
          company_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_run_companies_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_run_companies_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_run_keys: {
        Row: {
          agent_run_id: string
          task_code: string
          task_id: string | null
          task_updated_at: string
        }
        ComputedFields: never
        Insert: {
          agent_run_id: string
          task_code: string
          task_id?: string | null
          task_updated_at: string
        }
        Update: {
          agent_run_id?: string
          task_code?: string
          task_id?: string | null
          task_updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_run_keys_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_run_keys_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_runs: {
        Row: {
          created_by: string | null
          created_by_name: string
          discard_reasons: NonNullable<Json>
          error_code: string | null
          error_message: string | null
          finished_at: string | null
          id: string
          input_snapshot: NonNullable<Json>
          input_tokens: number | null
          model: string
          output_tokens: number | null
          prompt_version: string
          raw_response: string | null
          request_id: string | null
          resolution_reason: string | null
          resolution_status: string | null
          resolved_at: string | null
          resolved_by: string | null
          started_at: string
          status: string
          suggestions_created: number
          suggestions_discarded: number
          summary: string | null
        }
        ComputedFields: never
        Insert: {
          created_by?: string | null
          created_by_name: string
          discard_reasons?: NonNullable<Json>
          error_code?: string | null
          error_message?: string | null
          finished_at?: string | null
          id?: string
          input_snapshot: NonNullable<Json>
          input_tokens?: number | null
          model: string
          output_tokens?: number | null
          prompt_version: string
          raw_response?: string | null
          request_id?: string | null
          resolution_reason?: string | null
          resolution_status?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          started_at?: string
          status?: string
          suggestions_created?: number
          suggestions_discarded?: number
          summary?: string | null
        }
        Update: {
          created_by?: string | null
          created_by_name?: string
          discard_reasons?: NonNullable<Json>
          error_code?: string | null
          error_message?: string | null
          finished_at?: string | null
          id?: string
          input_snapshot?: NonNullable<Json>
          input_tokens?: number | null
          model?: string
          output_tokens?: number | null
          prompt_version?: string
          raw_response?: string | null
          request_id?: string | null
          resolution_reason?: string | null
          resolution_status?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          started_at?: string
          status?: string
          suggestions_created?: number
          suggestions_discarded?: number
          summary?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_runs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_runs_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_suggestions: {
        Row: {
          agent_run_id: string | null
          change: Json | null
          company_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decided_by_name: string | null
          id: string
          reason: string
          status: string
          task_id: string | null
          title: string
          type: string
        }
        ComputedFields: never
        Insert: {
          agent_run_id?: string | null
          change?: Json | null
          company_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_by_name?: string | null
          id?: string
          reason?: string
          status?: string
          task_id?: string | null
          title: string
          type: string
        }
        Update: {
          agent_run_id?: string | null
          change?: Json | null
          company_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decided_by_name?: string | null
          id?: string
          reason?: string
          status?: string
          task_id?: string | null
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_suggestions_agent_run_id_fkey"
            columns: ["agent_run_id"]
            isOneToOne: false
            referencedRelation: "agent_runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_suggestions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_suggestions_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_suggestions_task_id_fkey"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      approvals: {
        Row: {
          company_id: string
          decided_at: string
          decided_by: string | null
          decided_by_name: string
          decision: string
          id: string
          result: string
          suggestion_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          decided_at?: string
          decided_by?: string | null
          decided_by_name: string
          decision: string
          id?: string
          result: string
          suggestion_id: string
        }
        Update: {
          company_id?: string
          decided_at?: string
          decided_by?: string | null
          decided_by_name?: string
          decision?: string
          id?: string
          result?: string
          suggestion_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "approvals_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approvals_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approvals_suggestion_id_fkey"
            columns: ["suggestion_id"]
            isOneToOne: true
            referencedRelation: "ai_suggestions"
            referencedColumns: ["id"]
          },
        ]
      }
      companies: {
        Row: {
          active: boolean
          created_at: string
          id: string
          kind: string
          name: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          kind: string
          name: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          kind?: string
          name?: string
        }
        Relationships: []
      }
      positions: {
        Row: {
          created_at: string
          id: string
          name: string
          permissions: string[]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          permissions?: string[]
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          permissions?: string[]
        }
        Relationships: []
      }
      tasks: {
        Row: {
          assignee_id: string | null
          category: string
          company_id: string
          created_at: string
          created_by: string | null
          due_date: string
          id: string
          notes: string
          priority: string
          start_date: string
          status: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignee_id?: string | null
          category: string
          company_id: string
          created_at?: string
          created_by?: string | null
          due_date: string
          id?: string
          notes?: string
          priority?: string
          start_date: string
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          assignee_id?: string | null
          category?: string
          company_id?: string
          created_at?: string
          created_by?: string | null
          due_date?: string
          id?: string
          notes?: string
          priority?: string
          start_date?: string
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_assignee_id_fkey"
            columns: ["assignee_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      user_companies: {
        Row: {
          company_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          user_id: string
        }
        Update: {
          company_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_companies_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_companies_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          active: boolean
          auth_user_id: string | null
          created_at: string
          email: string
          id: string
          name: string
          position_id: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          auth_user_id?: string | null
          created_at?: string
          email: string
          id?: string
          name: string
          position_id?: string | null
        }
        Update: {
          active?: boolean
          auth_user_id?: string | null
          created_at?: string
          email?: string
          id?: string
          name?: string
          position_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "users_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      agent_actor_company_ids: {
        Args: { _auth_user_id: string }
        Returns: string[]
      }
      agent_actor_has_permission: {
        Args: { _auth_user_id: string; _key: string }
        Returns: boolean
      }
      can_view_agent_run: { Args: { p_run_id: string }; Returns: boolean }
      clean_stale_deactivated_agent_runs: {
        Args: {
          _auth_user_id: string
          _stale_minutes?: number
          _target_run_id?: string
        }
        Returns: Json
      }
      complete_agent_run: {
        Args: {
          _auth_user_id: string
          _input_tokens: number
          _output_tokens: number
          _raw_response: string
          _request_id: string
          _run_id: string
          _suggestions: Json
          _summary: string
        }
        Returns: Json
      }
      current_user_id: { Args: Record<PropertyKey, never>; Returns: string }
      decide_suggestion: {
        Args: { p_approve: boolean; p_id: string }
        Returns: Json
      }
      delete_member: { Args: { p_id: string }; Returns: undefined }
      fail_agent_run: {
        Args: {
          _auth_user_id: string
          _error_code: string
          _error_message: string
          _input_tokens: number
          _output_tokens: number
          _raw_response: string
          _request_id: string
          _run_id: string
          _status: string
        }
        Returns: boolean
      }
      has_permission: { Args: { _key: string }; Returns: boolean }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_valid_date: { Args: { p: string }; Returns: boolean }
      link_user_account: {
        Args: { _auth_user_id: string; _email: string }
        Returns: undefined
      }
      resolve_unknown_agent_run: {
        Args: {
          _auth_user_id: string
          _resolution_reason: string
          _resolution_status: string
          _run_id: string
        }
        Returns: boolean
      }
      save_member: {
        Args: {
          p_active: boolean
          p_company_ids: string[]
          p_email: string
          p_id: string
          p_name: string
          p_position_id: string
          p_role: Database["public"]["Enums"]["app_role"]
        }
        Returns: string
      }
      start_agent_run: {
        Args: {
          _auth_user_id: string
          _company_ids: string[]
          _input_snapshot: Json
          _model: string
          _prompt_version: string
          _task_mappings: Json
        }
        Returns: Json
      }
      user_company_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
      visible_user_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
    }
    Enums: {
      app_role: "admin" | "user"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "user"],
    },
  },
} as const
