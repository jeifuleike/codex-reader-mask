export type AdapterMode = 'reader' | 'search' | 'feed';
export type ThemeMode = 'light' | 'dark';
export type ThemeOverride = 'auto' | ThemeMode;
export type PageDirection = 'prev' | 'next';

export interface MediaItem {
  src: string;
  alt?: string;
}

export interface TextBlock {
  type: 'h' | 'p';
  text: string;
  level?: 1 | 2 | 3;
}

export interface CodeBlock {
  type: 'code';
  lang?: string;
  code: string;
}

export interface QuoteBlock {
  type: 'quote';
  text: string;
}

export interface ListBlock {
  type: 'list';
  ordered?: boolean;
  /** True when this block continues the final item of the preceding list block. */
  continuation?: boolean;
  items: string[];
}

export interface CardBlock {
  type: 'card';
  title: string;
  meta?: string;
  summary?: string;
  href?: string;
  media?: MediaItem[];
  onClick?: () => void;
}

export type ContentBlock = TextBlock | CardBlock | CodeBlock | QuoteBlock | ListBlock;

export interface ChapterItem {
  index: number;
  title: string;
  active?: boolean;
  synthetic?: boolean;
}

export interface NativeSidebarOptions {
  slotEl: HTMLElement | null;
  isMasked: boolean;
  getDisguisedTitle: (index: number) => string;
  onChapterWillChange: (title: string, index: number, isCurrent: boolean) => void;
}

export interface AdapterStartHelpers {
  clearFeed?: () => void;
}

export interface SourceAdapter {
  id: string;
  name: string;
  mode?: AdapterMode;
  disablePersistence?: boolean;
  match(url: URL): boolean;
  start(emitBlocks: (blocks: ContentBlock[]) => void, helpers?: AdapterStartHelpers): void;
  next(): void;
  prev(): void;
  onQuery?(keyword: string): void;
  getBookId?(): string;
  getCurrentChapter?(): string;
  getPageInfo?(): string;
  getChapters?(): Promise<ChapterItem[]> | ChapterItem[];
  selectChapter?(index: number): void;
  mountNativeChapterSidebar?(opts: NativeSidebarOptions): boolean;
  setNativeChapterMask?(masked: boolean): void;
  setNativeChapterVisible?(visible: boolean): void;
  requestSnapshot?(): void;
  getTheme?(): ThemeMode;
  observeTheme?(onChange: (theme: ThemeMode) => void): void;
}

export interface PageRecord {
  pageNum: number;
  pageLabel: string;
  sig: string;
  chapter: string;
  blocks: ContentBlock[];
  userPrompt: string;
  animate: boolean;
}

export interface ReaderSettings {
  maskChapters: boolean;
  enabled: boolean;
  /** Characters rendered per animation frame; `0` disables the typewriter and renders instantly. */
  typewriterCharsPerFrame: number;
  fontSizePx: number;
  lineHeight: number;
  chatWidthPx: number;
  themeOverride: ThemeOverride;
  sidebarCollapsed: boolean;
  /** Auto-open the Boss Overlay when the window loses focus or the page is hidden. */
  autoBossOnBlur: boolean;
  /** Adapter ids whose disguised shell is disabled on their own site only. */
  disabledAdapters: string[];
}
