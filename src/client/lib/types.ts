// Response shapes used by the client (mirrors the API; kept intentionally loose where the API passes DB rows through).
export type CriterionStatus = 'achieved' | 'not_achieved' | 'needs_review';
export type Band = 'pass' | 'merit' | 'distinction';

export interface Job {
  id: string;
  kind: string;
  targetId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
  stage: string | null;
  progress: number;
  error: { code: string; message: string } | null;
  result: unknown;
  createdAt: string;
  finishedAt: string | null;
}

export interface Unit { id: string; unit_number: number; title_en: string | null; title_ar: string | null; owner_id: string | null }

export interface Meta {
  user: { id: string; email: string | null; profile: { display_name: string | null; institution: string | null; ui_language: 'ar' | 'en'; ai_language: 'auto' | 'ar' | 'en' } | null };
  subjects: Array<{ id: string; code: string; name_en: string; name_ar: string }>;
  units: Unit[];
  ai: {
    chat: { provider: string; configured: boolean; implemented: boolean; model: string | null; reason: string | null };
    embeddings: { provider: string; model: string; configured: boolean };
  };
  detection: { provider: string; label: string; configured: boolean; minWords: number; reliableWords: number; maxChars: number; supportedLanguages: string | string[] };
}

export interface DocumentRow {
  id: string;
  purpose: string;
  title: string;
  description: string | null;
  doc_type: string;
  authority: string;
  unit_id: string | null;
  language: string | null;
  original_filename: string;
  file_size: number;
  page_count: number | null;
  page_source: 'pdf' | 'word_rendered' | 'none';
  segment_count: number;
  chunk_count: number;
  image_count: number;
  status: 'pending' | 'extracting' | 'embedding' | 'ready' | 'failed';
  status_detail: string | null;
  error_message: string | null;
  in_knowledge_base: boolean;
  extraction_notes: Array<{ code: string; detail?: Record<string, unknown> }>;
  created_at: string;
}

export interface Segment {
  id: number;
  seq: number;
  page_number: number | null;
  page_end: number | null;
  para_in_page: number | null;
  para_index: number;
  heading: string | null;
  kind: 'heading' | 'paragraph' | 'list_item' | 'table_row' | 'caption' | 'image';
  text: string;
}

export interface Citation {
  ref: string;
  documentId: string;
  documentTitle: string;
  authority: string;
  docType: string;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  excerpt: string;
}

export interface Criterion {
  id: string;
  code: string;
  band: Band;
  learning_aim: string | null;
  description: string;
  verification: 'unverified' | 'teacher_confirmed' | 'official_verified';
  origin: 'brief_extracted' | 'teacher_entered' | 'specification';
  source_location: string | null;
  explanation: CriterionExplanation | null;
}

export interface CriterionExplanation {
  code: string;
  command_verb: string;
  command_verb_meaning: string;
  what_it_requires: string;
  what_student_must_demonstrate: string[];
  satisfying_evidence: string[];
  band_difference: string;
  teaching_focus: string[];
  common_mistakes: string[];
  related_knowledge: Array<{ ref: string; why: string }>;
}

export interface Evidence {
  id: string;
  segment_id: number | null;
  page_number: number | null;
  page_end: number | null;
  para_index: number | null;
  para_in_page: number | null;
  quote: string;
  stance: 'supports' | 'partially_supports' | 'contradicts';
  explanation: string | null;
  verified: boolean;
  match_score: number | null;
  revision: number;
}

export interface CriterionResult {
  id: string;
  ai_status: CriterionStatus;
  ai_confidence: 'high' | 'medium' | 'low' | null;
  teacher_status: CriterionStatus | null;
  final_status: CriterionStatus;
  requirement: string | null;
  reasoning: string | null;
  requirement_breakdown: Array<{ element: string; met: 'yes' | 'partial' | 'no'; segments: number[] }>;
  missing_elements: string[];
  suggested_action: string | null;
  teacher_note: string | null;
  revision: number;
  last_changed_by: 'ai' | 'teacher';
  updated_at: string;
  evidence: Evidence[];
}

export interface AssessmentEvent {
  id: number;
  criterion_result_id: string | null;
  actor: 'ai' | 'teacher' | 'system';
  event_type: string;
  from_status: CriterionStatus | null;
  to_status: CriterionStatus | null;
  rationale: string | null;
  created_at: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system_note';
  content: string;
  citations: Citation[];
  tool_trace?: Array<{ name: string; ok: boolean }>;
  created_at: string;
}
