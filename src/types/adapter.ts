export type AdapterMode = 'reader' | 'search' | 'feed';
export type ThemeMode = 'light' | 'dark';
export type ThemeOverride = 'auto' | ThemeMode;
export type PageDirection = 'prev' | 'next';
export type ImageShieldMode = 'off' | 'blur' | 'collapse';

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

export interface TableBlock {
  type: 'table';
  headers: string[];
  rows: string[][];
  align?: Array<'left' | 'center' | 'right' | null>;
}

export type ContentBlock = TextBlock | CardBlock | CodeBlock | QuoteBlock | ListBlock | TableBlock;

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

export interface NextSourceHint {
  label: string;
  open: () => void;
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
  isAtStart?(): boolean;
  isAtEnd?(): boolean;
  nextSource?(): NextSourceHint | null;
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

export interface CustomBossScene {
  subtitle: string;
  language: string;
  userPrompt: string;
  code: string;
}

export interface BossScene {
  id: string;
  subtitle: string;
  language: string;
  thinkingSeconds: number;
  userPrompt: string;
  intro: string;
  code: string;
  constraints: readonly string[];
}

export interface ReaderSettings {
  maskChapters: boolean;
  enabled: boolean;
  /** Characters rendered per animation frame; `0` disables the typewriter and renders instantly. */
  typewriterCharsPerFrame: number;
  /** Maximum characters emitted per page when the active adapter supports dynamic pagination. */
  pageMaxChars: number;
  fontSizePx: number;
  lineHeight: number;
  chatWidthPx: number;
  themeOverride: ThemeOverride;
  sidebarCollapsed: boolean;
  /** Auto-open the Boss Overlay when the window loses focus or the page is hidden. */
  autoBossOnBlur: boolean;
  /** Optional http(s) URL to navigate to on Boss Key; empty falls back to the built-in code overlay. */
  bossUrl: string;
  /** Adapter ids whose disguised shell is disabled on their own site only. */
  disabledAdapters: string[];
  /** Custom mask title; empty falls back to the built-in disguised title. */
  customMaskTitle: string;
  /** User-defined Boss Key scene; `null` uses the built-in scene rotation. */
  customBossScene: CustomBossScene | null;
  /** How images are shielded in the disguised feed. */
  imageShieldMode: ImageShieldMode;
  /** Auto-scroll speed in px/s. */
  autoScrollSpeed: number;
}
