export type SegmentKind = 'heading' | 'paragraph' | 'list_item' | 'table_row' | 'caption' | 'image';
export type PageSource = 'pdf' | 'word_rendered' | 'none';

/** A paragraph-level unit with a stable, honest location. */
export interface ExtractedSegment {
  kind: SegmentKind;
  text: string;
  /** 1-based page where the segment starts; null when the format has no reliable pages. */
  page: number | null;
  /** Page where the segment ends if it spans a page break. */
  pageEnd: number | null;
  heading: string | null;
}

export interface ExtractionNote {
  code: string;
  detail?: Record<string, unknown>;
}

export interface ExtractionResult {
  segments: ExtractedSegment[];
  pageCount: number | null;
  pageSource: PageSource;
  imageCount: number;
  notes: ExtractionNote[];
}

export interface StoredSegment {
  seq: number;
  page_number: number | null;
  page_end: number | null;
  para_in_page: number | null;
  para_index: number;
  heading: string | null;
  kind: SegmentKind;
  text: string;
  char_count: number;
}
