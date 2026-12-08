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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      admin_requests: {
        Row: {
          activity_key: string | null
          created_at: string
          description: string
          effort: string
          id: string
          kind: string
          lovable_prompt: string
          operation_id: string | null
          page: string
          priority: string
          requested_by: string
          status: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activity_key?: string | null
          created_at?: string
          description?: string
          effort?: string
          id?: string
          kind?: string
          lovable_prompt?: string
          operation_id?: string | null
          page?: string
          priority?: string
          requested_by?: string
          status?: string
          title: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          activity_key?: string | null
          created_at?: string
          description?: string
          effort?: string
          id?: string
          kind?: string
          lovable_prompt?: string
          operation_id?: string | null
          page?: string
          priority?: string
          requested_by?: string
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      bulk_operation_locks: {
        Row: {
          acquired_at: string
          operation_id: string
          resource: string
        }
        ComputedFields: never
        Insert: {
          acquired_at?: string
          operation_id: string
          resource: string
        }
        Update: {
          acquired_at?: string
          operation_id?: string
          resource?: string
        }
        Relationships: []
      }
      bulk_operations: {
        Row: {
          actor: string
          attempts: NonNullable<Json>
          created_at: string
          execution_token: string | null
          id: string
          input: NonNullable<Json>
          kind: string
          outcomes: NonNullable<Json>
          page: string
          reconciliation: NonNullable<Json>
          status: string
          summary: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          actor: string
          attempts?: NonNullable<Json>
          created_at?: string
          execution_token?: string | null
          id: string
          input?: NonNullable<Json>
          kind: string
          outcomes?: NonNullable<Json>
          page?: string
          reconciliation?: NonNullable<Json>
          status?: string
          summary?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          actor?: string
          attempts?: NonNullable<Json>
          created_at?: string
          execution_token?: string | null
          id?: string
          input?: NonNullable<Json>
          kind?: string
          outcomes?: NonNullable<Json>
          page?: string
          reconciliation?: NonNullable<Json>
          status?: string
          summary?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      dashboard_charts: {
        Row: {
          created_at: string
          created_by: string
          dashboard: string
          id: string
          prompt: string
          spec: NonNullable<Json>
          title: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string
          dashboard: string
          id?: string
          prompt?: string
          spec?: NonNullable<Json>
          title: string
          user_id?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          dashboard?: string
          id?: string
          prompt?: string
          spec?: NonNullable<Json>
          title?: string
          user_id?: string
        }
        Relationships: []
      }
      dell_company_revenues: {
        Row: {
          calendar_year: number
          company_key: string
          revenue: number | null
          sell_in_comment: string | null
          sell_in_trend: string | null
          sell_with_comment: string | null
          sell_with_revenue: number | null
          sell_with_trend: string | null
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          calendar_year: number
          company_key: string
          revenue?: number | null
          sell_in_comment?: string | null
          sell_in_trend?: string | null
          sell_with_comment?: string | null
          sell_with_revenue?: number | null
          sell_with_trend?: string | null
          updated_at?: string
          updated_by?: string
        }
        Update: {
          calendar_year?: number
          company_key?: string
          revenue?: number | null
          sell_in_comment?: string | null
          sell_in_trend?: string | null
          sell_with_comment?: string | null
          sell_with_revenue?: number | null
          sell_with_trend?: string | null
          updated_at?: string
          updated_by?: string
        }
        Relationships: []
      }
      dell_investment_summaries: {
        Row: {
          added_companies: string[]
          bullets: string[]
          calendar_year: number
          company_notes: NonNullable<Json>
          hidden_companies: string[]
          id: string
          section: string
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          added_companies?: string[]
          bullets?: string[]
          calendar_year: number
          company_notes?: NonNullable<Json>
          hidden_companies?: string[]
          id?: string
          section: string
          updated_at?: string
          updated_by?: string
        }
        Update: {
          added_companies?: string[]
          bullets?: string[]
          calendar_year?: number
          company_notes?: NonNullable<Json>
          hidden_companies?: string[]
          id?: string
          section?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: []
      }
      dell_quarter_summaries: {
        Row: {
          concerning: string[]
          id: string
          kind: string
          positive: string[]
          quarter: string
          updated_at: string
          updated_by: string
          watch: string[]
        }
        ComputedFields: never
        Insert: {
          concerning?: string[]
          id?: string
          kind: string
          positive?: string[]
          quarter: string
          updated_at?: string
          updated_by?: string
          watch?: string[]
        }
        Update: {
          concerning?: string[]
          id?: string
          kind?: string
          positive?: string[]
          quarter?: string
          updated_at?: string
          updated_by?: string
          watch?: string[]
        }
        Relationships: []
      }
      external_dashboard_edits: {
        Row: {
          company: string
          created_at: string
          dashboard_id: string
          field: string
          id: string
          new_value: string
          old_value: string
          viewer_email: string
        }
        ComputedFields: never
        Insert: {
          company: string
          created_at?: string
          dashboard_id: string
          field: string
          id?: string
          new_value?: string
          old_value?: string
          viewer_email: string
        }
        Update: {
          company?: string
          created_at?: string
          dashboard_id?: string
          field?: string
          id?: string
          new_value?: string
          old_value?: string
          viewer_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_dashboard_edits_dashboard_id_fkey"
            columns: ["dashboard_id"]
            isOneToOne: false
            referencedRelation: "external_dashboards"
            referencedColumns: ["id"]
          },
        ]
      }
      external_dashboard_viewers: {
        Row: {
          added_by: string
          created_at: string
          dashboard_id: string
          email: string
          id: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string
          created_at?: string
          dashboard_id: string
          email: string
          id?: string
        }
        Update: {
          added_by?: string
          created_at?: string
          dashboard_id?: string
          email?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "external_dashboard_viewers_dashboard_id_fkey"
            columns: ["dashboard_id"]
            isOneToOne: false
            referencedRelation: "external_dashboards"
            referencedColumns: ["id"]
          },
        ]
      }
      external_dashboards: {
        Row: {
          active: boolean
          audience: string
          companies: string[]
          created_at: string
          created_by: string
          editable_fields: string[]
          id: string
          kind: string
          show_notes: boolean
          title: string
          token: string
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          audience?: string
          companies?: string[]
          created_at?: string
          created_by?: string
          editable_fields?: string[]
          id?: string
          kind?: string
          show_notes?: boolean
          title: string
          token?: string
          updated_at?: string
          updated_by?: string
        }
        Update: {
          active?: boolean
          audience?: string
          companies?: string[]
          created_at?: string
          created_by?: string
          editable_fields?: string[]
          id?: string
          kind?: string
          show_notes?: boolean
          title?: string
          token?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: []
      }
      morning_briefs: {
        Row: {
          brief: NonNullable<Json>
          brief_date: string
          cowork_text: string
          created_at: string
          email_error: string
          email_status: string
          error: string
          id: string
          owner_email: string
          source_message_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          brief?: NonNullable<Json>
          brief_date: string
          cowork_text?: string
          created_at?: string
          email_error?: string
          email_status?: string
          error?: string
          id?: string
          owner_email: string
          source_message_id?: string
          status?: string
          updated_at?: string
        }
        Update: {
          brief?: NonNullable<Json>
          brief_date?: string
          cowork_text?: string
          created_at?: string
          email_error?: string
          email_status?: string
          error?: string
          id?: string
          owner_email?: string
          source_message_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      personal_granola_connections: {
        Row: {
          connected_at: string
          key_ciphertext: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string
          key_ciphertext: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connected_at?: string
          key_ciphertext?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      sheet_mirror_rows: {
        Row: {
          cells: NonNullable<Json>
          row_no: number
          spreadsheet_id: string
          tab: string
        }
        ComputedFields: never
        Insert: {
          cells?: NonNullable<Json>
          row_no: number
          spreadsheet_id: string
          tab: string
        }
        Update: {
          cells?: NonNullable<Json>
          row_no?: number
          spreadsheet_id?: string
          tab?: string
        }
        Relationships: [
          {
            foreignKeyName: "sheet_mirror_rows_spreadsheet_id_tab_fkey"
            columns: ["spreadsheet_id", "tab"]
            isOneToOne: false
            referencedRelation: "sheet_mirror_tabs"
            referencedColumns: ["spreadsheet_id", "tab"]
          },
        ]
      }
      sheet_mirror_state: {
        Row: {
          checked_at: string | null
          drive_modified_at: string
          last_error: string
          last_result: NonNullable<Json>
          spreadsheet_id: string
          synced_at: string | null
        }
        ComputedFields: never
        Insert: {
          checked_at?: string | null
          drive_modified_at?: string
          last_error?: string
          last_result?: NonNullable<Json>
          spreadsheet_id: string
          synced_at?: string | null
        }
        Update: {
          checked_at?: string | null
          drive_modified_at?: string
          last_error?: string
          last_result?: NonNullable<Json>
          spreadsheet_id?: string
          synced_at?: string | null
        }
        Relationships: []
      }
      sheet_mirror_tabs: {
        Row: {
          content_hash: string
          created_at: string
          dirty: boolean
          patched_at: string | null
          row_count: number
          snapshot: Json | null
          spreadsheet_id: string
          stale: boolean
          synced_at: string | null
          tab: string
        }
        ComputedFields: never
        Insert: {
          content_hash?: string
          created_at?: string
          dirty?: boolean
          patched_at?: string | null
          row_count?: number
          snapshot?: Json | null
          spreadsheet_id: string
          stale?: boolean
          synced_at?: string | null
          tab: string
        }
        Update: {
          content_hash?: string
          created_at?: string
          dirty?: boolean
          patched_at?: string | null
          row_count?: number
          snapshot?: Json | null
          spreadsheet_id?: string
          stale?: boolean
          synced_at?: string | null
          tab?: string
        }
        Relationships: []
      }
      vic_messages: {
        Row: {
          created_at: string
          id: string
          message: NonNullable<Json>
          message_id: string
          role: string
          thread_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          message: NonNullable<Json>
          message_id: string
          role: string
          thread_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          message?: NonNullable<Json>
          message_id?: string
          role?: string
          thread_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vic_messages_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "vic_threads"
            referencedColumns: ["id"]
          },
        ]
      }
      vic_threads: {
        Row: {
          created_at: string
          id: string
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      vic_whatsapp_links: {
        Row: {
          created_at: string
          last_message_at: string | null
          phone_e164: string
          team_email: string
          thread_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          last_message_at?: string | null
          phone_e164: string
          team_email: string
          thread_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          last_message_at?: string | null
          phone_e164?: string
          team_email?: string
          thread_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vic_whatsapp_links_thread_id_fkey"
            columns: ["thread_id"]
            isOneToOne: false
            referencedRelation: "vic_threads"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      begin_bulk_attempt: {
        Args: { p_id: string; p_token: string }
        Returns: boolean
      }
      checkpoint_bulk_attempt: {
        Args: { p_id: string; p_outcomes: Json; p_token: string }
        Returns: boolean
      }
      claim_bulk_operation_lock: {
        Args: { p_operation_id: string; p_resource: string }
        Returns: boolean
      }
      finish_bulk_attempt: {
        Args: {
          p_attempt: Json
          p_id: string
          p_outcomes: Json
          p_status: string
          p_summary: string
          p_token: string
        }
        Returns: boolean
      }
      is_team_member: { Args: Record<PropertyKey, never>; Returns: boolean }
      mirror_append_rows: {
        Args: {
          p_rows: Json
          p_sheet: string
          p_start_row: number
          p_tab: string
        }
        Returns: boolean
      }
      mirror_confirm_current: {
        Args: { p_checked_at: string; p_sheet: string }
        Returns: number
      }
      mirror_mark_stale: {
        Args: { p_sheet: string; p_tab: string }
        Returns: undefined
      }
      mirror_patch_cells: {
        Args: { p_cells: Json; p_sheet: string; p_tab: string }
        Returns: boolean
      }
      mirror_put_rows: {
        Args: {
          p_col: number
          p_rows: Json
          p_sheet: string
          p_start_row: number
          p_tab: string
        }
        Returns: boolean
      }
      mirror_read_tab: {
        Args: { p_sheet: string; p_tab: string }
        Returns: Json
      }
      mirror_replace_tab: {
        Args: {
          p_hash: string
          p_rows: Json
          p_sheet: string
          p_started_at: string
          p_tab: string
        }
        Returns: string
      }
      mirror_splice: {
        Args: { p_col: number; p_old: Json; p_vals: Json }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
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
    Enums: {},
  },
} as const
