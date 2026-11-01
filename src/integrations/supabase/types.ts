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
      desk_config: {
        Row: {
          alerts_enabled: boolean
          client_id: string
          crude_fut_id: string
          crude_fut_symbol: string
          engine_flags: Json
          id: number
          lease_until: string | null
          nifty_fut_id: string
          nifty_fut_symbol: string
          paused_reason: string | null
          telegram_chat_id: string
          token: string
          token_saved_at: string | null
          updated_at: string
        }
        Insert: {
          alerts_enabled?: boolean
          client_id?: string
          crude_fut_id?: string
          crude_fut_symbol?: string
          engine_flags?: Json
          id?: number
          lease_until?: string | null
          nifty_fut_id?: string
          nifty_fut_symbol?: string
          paused_reason?: string | null
          telegram_chat_id?: string
          token?: string
          token_saved_at?: string | null
          updated_at?: string
        }
        Update: {
          alerts_enabled?: boolean
          client_id?: string
          crude_fut_id?: string
          crude_fut_symbol?: string
          engine_flags?: Json
          id?: number
          lease_until?: string | null
          nifty_fut_id?: string
          nifty_fut_symbol?: string
          paused_reason?: string | null
          telegram_chat_id?: string
          token?: string
          token_saved_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      desk_instruments: {
        Row: {
          atr_period: number
          chain_underlying_scrip: string
          chain_underlying_seg: string
          created_at: string
          enabled: boolean
          exchange: string
          fut_id: string
          fut_instrument: string
          fut_segment: string
          fut_symbol: string
          hours: string
          htf_clearance_r: number
          id: string
          label: string
          lot: number
          max_candle_atr_mult: number
          max_pain_band: number
          max_risk: number
          min_aaa_rr: number
          min_aaa_rvol: number
          min_risk: number
          overextend_pts: number
          overlap_band: number
          prime_windows: Json | null
          retest_band: number
          scrip_exch: string
          session_end: number
          session_open_min: number
          session_start: number
          sim_base: number
          sim_scale: number
          sl_buffer: number
          sort_order: number
          spot_id: number | null
          spot_seg: string | null
          symbol_prefix: string
          trap_band: number
          updated_at: string
          wall_map_range: number
          wall_oi_band: number
          wall_zone: number
        }
        Insert: {
          atr_period?: number
          chain_underlying_scrip?: string
          chain_underlying_seg?: string
          created_at?: string
          enabled?: boolean
          exchange?: string
          fut_id?: string
          fut_instrument?: string
          fut_segment?: string
          fut_symbol?: string
          hours?: string
          htf_clearance_r?: number
          id: string
          label: string
          lot?: number
          max_candle_atr_mult?: number
          max_pain_band?: number
          max_risk?: number
          min_aaa_rr?: number
          min_aaa_rvol?: number
          min_risk?: number
          overextend_pts?: number
          overlap_band?: number
          prime_windows?: Json | null
          retest_band?: number
          scrip_exch?: string
          session_end?: number
          session_open_min?: number
          session_start?: number
          sim_base?: number
          sim_scale?: number
          sl_buffer?: number
          sort_order?: number
          spot_id?: number | null
          spot_seg?: string | null
          symbol_prefix?: string
          trap_band?: number
          updated_at?: string
          wall_map_range?: number
          wall_oi_band?: number
          wall_zone?: number
        }
        Update: {
          atr_period?: number
          chain_underlying_scrip?: string
          chain_underlying_seg?: string
          created_at?: string
          enabled?: boolean
          exchange?: string
          fut_id?: string
          fut_instrument?: string
          fut_segment?: string
          fut_symbol?: string
          hours?: string
          htf_clearance_r?: number
          id?: string
          label?: string
          lot?: number
          max_candle_atr_mult?: number
          max_pain_band?: number
          max_risk?: number
          min_aaa_rr?: number
          min_aaa_rvol?: number
          min_risk?: number
          overextend_pts?: number
          overlap_band?: number
          prime_windows?: Json | null
          retest_band?: number
          scrip_exch?: string
          session_end?: number
          session_open_min?: number
          session_start?: number
          sim_base?: number
          sim_scale?: number
          sl_buffer?: number
          sort_order?: number
          spot_id?: number | null
          spot_seg?: string | null
          symbol_prefix?: string
          trap_band?: number
          updated_at?: string
          wall_map_range?: number
          wall_oi_band?: number
          wall_zone?: number
        }
        Relationships: []
      }
      desk_state: {
        Row: {
          basis: number | null
          candles: Json
          chain: Json
          error: string | null
          expiry: string | null
          instrument: string
          last_closed_t: number | null
          ltp: number | null
          spot_ltp: number | null
          status: string
          updated_at: string
        }
        Insert: {
          basis?: number | null
          candles?: Json
          chain?: Json
          error?: string | null
          expiry?: string | null
          instrument: string
          last_closed_t?: number | null
          ltp?: number | null
          spot_ltp?: number | null
          status?: string
          updated_at?: string
        }
        Update: {
          basis?: number | null
          candles?: Json
          chain?: Json
          error?: string | null
          expiry?: string | null
          instrument?: string
          last_closed_t?: number | null
          ltp?: number | null
          spot_ltp?: number | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      desk_trades: {
        Row: {
          data: Json
          id: string
          instrument: string
          opened_at: string
          status: string
          updated_at: string
        }
        Insert: {
          data: Json
          id: string
          instrument: string
          opened_at?: string
          status: string
          updated_at?: string
        }
        Update: {
          data?: Json
          id?: string
          instrument?: string
          opened_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      acquire_desk_lease: { Args: { _seconds: number }; Returns: boolean }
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
