import { z } from "zod";

export const BookOfferSchema = z.object({
  book: z.string().min(1),
  odds: z.string().min(2),
  oddsNum: z.number().int().refine((n) => n <= -100 || n >= 100, {
    message: "American odds must be <= -100 or >= 100",
  }),
  imp: z.number().min(0).max(100),
  capturedAt: z.string().min(1),
});

export type BookOffer = z.infer<typeof BookOfferSchema>;

export const ShowHeadlineSchema = z.object({
  category: z.string(),
  leader: z.string(),
  pct: z.number().min(0).max(100),
});

export const ShowTopOutlierSchema = z.object({
  name: z.string(),
  book: z.string(),
  odds: z.string(),
  off: z.number().min(0),
});

export const ShowSummarySchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  subtitle: z.string(),
  ceremonyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["live", "upcoming", "archived"]),
  categoryCount: z.number().int().nonnegative(),
  generatedAt: z.string().nullable(),
  hasNominations: z.boolean().optional(),
  headline: ShowHeadlineSchema.nullable().optional(),
  topOutlier: ShowTopOutlierSchema.nullable().optional(),
});

export type ShowSummary = z.infer<typeof ShowSummarySchema>;

export const ShowsIndexSchema = z.object({
  version: z.string(),
  generatedAt: z.string(),
  shows: z.array(ShowSummarySchema),
});

export type ShowsIndex = z.infer<typeof ShowsIndexSchema>;

export const MoverItemSchema = z.object({
  contenderId: z.number().int(),
  name: z.string(),
  cat: z.string(),
  catSlug: z.string(),
  chg: z.number(),
});

export type MoverItem = z.infer<typeof MoverItemSchema>;

export const ContenderItemSchema = z.object({
  id: z.number().int(),
  slug: z.string().min(1),
  name: z.string().min(1),
  sub: z.string(),
  pic: z.boolean(),
  img: z.string().min(1).optional(),
  backdrop: z.string().min(1).optional(),
  pct: z.number().min(0).max(100),
  chg: z.number(),
  kalshi: z.number().min(0).max(100).nullable(),
  poly: z.number().min(0).max(100).nullable(),
  best: BookOfferSchema.nullable(),
  second: BookOfferSchema.nullable(),
  allBooks: z.array(BookOfferSchema).optional(),
});

export type ContenderItem = z.infer<typeof ContenderItemSchema>;

export const CategoryBoardSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  sub: z.string(),
  contenders: z.array(ContenderItemSchema),
});

export type CategoryBoard = z.infer<typeof CategoryBoardSchema>;

export const OutlierItemSchema = z.object({
  contenderId: z.number().int(),
  name: z.string(),
  cat: z.string(),
  catSlug: z.string(),
  book: z.string(),
  odds: z.string(),
  poly: z.number().min(0).max(100),
  off: z.number().min(0),
  dir: z.enum(["LONG", "SHORT"]),
  pic: z.boolean(),
  img: z.string().min(1).optional(),
});

export type OutlierItem = z.infer<typeof OutlierItemSchema>;

export const BoardSnapshotSchema = z.object({
  version: z.string(),
  showSlug: z.string().min(1),
  showName: z.string().min(1),
  showShortName: z.string().min(1),
  ceremonyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  generatedAt: z.string(),
  staleAfterHours: z.number().positive(),
  movers: z.array(MoverItemSchema),
  categories: z.array(CategoryBoardSchema),
  outliers: z.array(OutlierItemSchema),
});

export type BoardSnapshot = z.infer<typeof BoardSnapshotSchema>;

export const NominationsCategorySchema = CategoryBoardSchema.extend({
  slotLimit: z.number().int().positive(),
});

export type NominationsCategory = z.infer<typeof NominationsCategorySchema>;

export const NominationsSnapshotSchema = z.object({
  version: z.string(),
  showSlug: z.string().min(1),
  showName: z.string().min(1),
  showShortName: z.string().min(1),
  nominationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  generatedAt: z.string(),
  staleAfterHours: z.number().positive(),
  historySlug: z.string().min(1),
  categories: z.array(NominationsCategorySchema),
});

export type NominationsSnapshot = z.infer<typeof NominationsSnapshotSchema>;

export const CatalystMarkerSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  label: z.string().min(1),
});

export type CatalystMarker = z.infer<typeof CatalystMarkerSchema>;

export const HistoryPointSchema = z.tuple([
  z.string().min(1),
  z.number().min(0).max(100),
]);

export const ContenderHistorySeriesSchema = z.object({
  contenderId: z.number().int(),
  name: z.string().min(1),
  polymarket: z.array(HistoryPointSchema),
  kalshi: z.array(HistoryPointSchema),
});

export type ContenderHistorySeries = z.infer<typeof ContenderHistorySeriesSchema>;

export const CategoryHistorySchema = z.object({
  showSlug: z.string().min(1),
  categorySlug: z.string().min(1),
  generatedAt: z.string(),
  catalysts: z.array(CatalystMarkerSchema),
  series: z.record(z.string(), ContenderHistorySeriesSchema),
});

export type CategoryHistory = z.infer<typeof CategoryHistorySchema>;

// Manual Override JSON Contract (`publisher/overrides/{show-slug}.json`)
export const OverrideBookQuoteSchema = z.object({
  book: z.string().min(1),
  oddsAmerican: z.number().int().refine((n) => n <= -100 || n >= 100, {
    message: "American odds must be <= -100 or >= 100",
  }),
});

export const OverrideContenderSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  filmSub: z.string().default(""),
  polyPct: z.number().min(0).max(100).nullable(),
  polyPrev24hPct: z.number().min(0).max(100).nullable().optional(),
  kalshiPct: z.number().min(0).max(100).nullable().optional(),
  polyHistory: z.array(HistoryPointSchema).optional(),
  kalshiHistory: z.array(HistoryPointSchema).optional(),
  books: z.array(OverrideBookQuoteSchema).default([]),
});

export const OverrideCategorySchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  subtitle: z.string().default(""),
  sortOrder: z.number().int().default(100),
  isPersonCat: z.boolean().default(false),
  contenders: z.array(OverrideContenderSchema),
});

export const OverrideShowSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(1),
  subtitle: z.string().default("film categories only"),
  ceremonyDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(["live", "upcoming", "archived"]).default("live"),
  sortOrder: z.number().int().default(100),
  staleAfterHours: z.number().int().positive().default(30),
  catalysts: z
    .array(
      z.object({
        eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        label: z.string().min(1),
        shortLabel: z.string().min(1),
      })
    )
    .default([]),
  categories: z.array(OverrideCategorySchema),
});

export type OverrideShow = z.infer<typeof OverrideShowSchema>;
