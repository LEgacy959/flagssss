export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Table<Row, Insert, Update> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

type ProfileRow = {
  id: string;
  username: string;
  avatar_key: string;
  avatar_path: string | null;
  created_at: string;
};

type ProfileStatsRow = {
  user_id: string;
  games_played: number;
  total_points: number;
  best_score: number;
  total_correct: number;
  total_answers: number;
  countries_played: string[];
  updated_at: string;
};

type GameRunRow = {
  id: string;
  user_id: string;
  client_run_id: string;
  mode: 'world' | 'continent' | 'endless' | 'time' | 'survival' | 'choice' | 'hardcore' | 'daily';
  continent: 'EU' | 'AS' | 'AF' | 'NA' | 'SA' | 'OC' | null;
  difficulty: 'easy' | 'medium' | 'hard' | 'expert';
  score: number;
  correct: number;
  total_questions: number;
  best_combo: number;
  duration_ms: number;
  avg_answer_ms: number;
  countries_played: string[];
  daily_date: string | null;
  verified: boolean;
  submitted_at: string;
};

export interface Database {
  public: {
    Tables: {
      profiles: Table<
        ProfileRow,
        Pick<ProfileRow, 'id' | 'username'> & Partial<Pick<ProfileRow, 'avatar_key' | 'avatar_path' | 'created_at'>>,
        Partial<Pick<ProfileRow, 'username' | 'avatar_key' | 'avatar_path'>>
      >;
      profile_stats: Table<ProfileStatsRow, Pick<ProfileStatsRow, 'user_id'> & Partial<ProfileStatsRow>, Partial<ProfileStatsRow>>;
      run_sessions: Table<
        { id: string; user_id: string; client_run_id: string; config: Json; question_set: Json; status: 'started' | 'submitted' | 'expired'; current_index: number; current_combo: number; score_total: number; correct_total: number; best_combo: number; answer_ms_total: number; hint_count: number; answer_log: Json; question_started_at: string; question_issued: boolean; created_at: string; expires_at: string; submitted_at: string | null },
        never,
        never
      >;
      game_runs: Table<GameRunRow, never, never>;
      legacy_imports: Table<{ user_id: string; migration_id: string; imported_data: Json; created_at: string }, never, never>;
      leaderboard_entries: Table<
        { scope: 'overall' | 'mode' | 'continent' | 'daily'; scope_key: string; user_id: string; best_score: number; total_points: number; games_played: number; total_correct: number; total_answers: number; updated_at: string },
        never,
        never
      >;
    };
    Views: {
      public_profiles: {
        Row: {
          id: string;
          username: string;
          avatar_key: string;
          avatar_path: string | null;
          created_at: string;
          games_played: number;
          total_points: number;
          best_score: number;
          total_correct: number;
          total_answers: number;
          accuracy: number;
          countries_played: number;
        };
        Relationships: [];
      };
    };
    Functions: {
      friend_duel_create: { Args: { p_target: string; p_duration: number; p_region: string }; Returns: string };
      friend_duel_action: { Args: { p_id: string; p_action: string }; Returns: string };
      friend_duel_answer: { Args: { p_id: string; p_index: number; p_answer: string }; Returns: string };
      friend_duel_state: { Args: { p_id: string }; Returns: Json };
      friend_duel_list: { Args: Record<string, never>; Returns: Json[] };
      friend_search: {
        Args: { p_username: string };
        Returns: { user_id: string | null; username: string | null; avatar_key: string | null; avatar_path: string | null; relationship: string }[];
      };
      friend_list: {
        Args: Record<string, never>;
        Returns: { user_id: string; username: string; avatar_key: string; avatar_path: string | null; relationship: string }[];
      };
      friend_mutate: {
        Args: { p_action: string; p_target: string };
        Returns: string;
      };
      create_game_run: {
        Args: { p_user_id: string; p_client_run_id: string; p_config: Json; p_question_set: Json; p_expires_at: string };
        Returns: { id: string; question_set: Json; created_at: string; expires_at: string }[];
      };
      finalize_game_run: {
        Args: {
          p_run_id: string;
          p_user_id: string;
          p_mode: GameRunRow['mode'];
          p_continent: GameRunRow['continent'];
          p_difficulty: GameRunRow['difficulty'];
          p_score: number;
          p_correct: number;
          p_total_questions: number;
          p_best_combo: number;
          p_duration_ms: number;
          p_avg_answer_ms: number;
          p_countries_played: string[];
          p_daily_date: string | null;
        };
        Returns: { run_id: string; submitted_at: string; score: number; correct: number; total_questions: number; duration_ms: number }[];
      };
      use_game_hint: {
        Args: { p_run_id: string; p_user_id: string; p_answer_index: number; p_max_hints: number };
        Returns: number;
      };
      record_game_answer: {
        Args: { p_run_id: string; p_user_id: string; p_answer_index: number; p_input: Json; p_result: Json; p_correct: boolean; p_score_gain: number; p_combo: number; p_best_combo: number; p_answer_ms: number };
        Returns: Json;
      };
      issue_game_question: {
        Args: { p_run_id: string; p_user_id: string; p_question_index: number };
        Returns: Json;
      };
      get_my_verified_run_xp: {
        Args: Record<string, never>;
        Returns: number;
      };
      get_my_account_progress: {
        Args: Record<string, never>;
        Returns: Json;
      };
      get_my_run_history: {
        Args: { p_limit: number; p_before: string | null };
        Returns: {
          run_id: string;
          mode: string;
          continent: string | null;
          difficulty: string;
          score: number;
          correct: number;
          total_questions: number;
          best_combo: number;
          duration_ms: number;
          avg_answer_ms: number;
          daily_date: string | null;
          submitted_at: string;
          xp: number;
        }[];
      };
      account_level_info: {
        Args: { p_xp: number };
        Returns: { level: number; level_xp: number; level_need: number }[];
      };
      get_verified_run_xp: {
        Args: { p_run_id: string; p_user_id: string };
        Returns: number | null;
      };
      get_leaderboard_page: {
        Args: { p_scope: string; p_scope_key?: string; p_search?: string; p_limit?: number; p_offset?: number };
        Returns: { rank: number; user_id: string; username: string; avatar_key: string; best_score: number; total_points: number; games_played: number; accuracy: number; avatar_path: string | null }[];
      };
      get_my_leaderboard_rank: {
        Args: { p_scope: string; p_scope_key?: string };
        Returns: { rank: number; best_score: number; total_points: number; games_played: number }[];
      };
      get_cloud_leaderboard: {
        Args: { p_scope: string; p_scope_key: string; p_limit: number; p_offset: number };
        Returns: { rank: number; user_id: string; username: string; avatar_key: string; avatar_path: string | null; best_score: number; total_points: number; games_played: number; accuracy: number; is_me: boolean }[];
      };
      get_my_cloud_leaderboard_rank: {
        Args: { p_scope: string; p_scope_key: string };
        Returns: { rank: number; best_score: number; total_points: number; games_played: number; accuracy: number }[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}
