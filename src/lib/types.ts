import type { CourseDetails } from "./course-details";

export const regions = ["港島", "九龍", "新界", "離島"] as const;
export const countries = ["香港", "台灣", "日本", "韓國", "新加坡"] as const;
export type Country = (typeof countries)[number];
export const distanceOptions = ["5K", "10K", "半馬", "全馬", "其他"] as const;
export const registrationLabels = {
  open: "接受申請",
  upcoming: "未開放",
  waitlist: "候補",
  full: "額滿",
  closed: "已截止",
  unknown: "待核實",
} as const;
export type RegistrationStatus = keyof typeof registrationLabels;
export type Region = (typeof regions)[number];
export interface Source {
  id: string;
  title: string;
  url: string;
  checkedAt: string;
  fields: string[];
  note?: string;
}
export const channelTypeLabels = {
  general: "一般報名",
  priority: "優先報名",
  charity: "慈善報名",
  hotel: "住宿連名額",
} as const;
export type ChannelType = keyof typeof channelTypeLabels;
export interface RatingEvidence {
  sourceIds: string[];
  cutoffMinutes?: number;
  entry?: "open" | "restricted" | "youth" | "mixed";
  transport?: "organizer-shuttle" | "special-service-required";
  note: string;
}
export interface RegistrationChannel {
  id: string;
  type: ChannelType;
  name: string;
  registrationMethod: string;
  eligibility: string;
  price: number | null;
  currency: "HKD" | "USD";
  priceType?: "entry-fee" | "minimum-donation" | "package";
  priceUnit?: string;
  priceNote?: string;
  status: RegistrationStatus;
  registrationStart?: string;
  deadline?: string;
  registrationDeadlineCondition?: "until-full";
  registrationUrl?: string;
  registrationOpensAt?: string;
  registrationClosesAt?: string;
  registrationVerifiedAt?: string;
  publicFormUnavailableSourceId?: string;
  soldOutSourceId?: string;
  resultAnnouncedAt?: string;
  paymentClosesAt?: string;
  registrationNote?: string;
  sourceIds: string[];
}
export interface TimedLap {
  durationMinutes: number;
  lapDistanceKm: number;
}
export interface RaceGroup {
  id: string;
  name: string;
  distanceKm: number | null;
  timedLap?: TimedLap;
  date: string;
  endDate?: string;
  limit?: string;
  startTime?: string;
  region?: Region | null;
  venue?: string;
  sourceIds?: string[];
  channels: RegistrationChannel[];
  charityEntry?: { officialUrl: string };
  ratingEvidence?: RatingEvidence;
  course?: CourseDetails;
  logistics?: { waves?: string; transport?: string; bagDrop?: string; racePack?: string };
}
export interface Race {
  id: string;
  slug: string;
  name: string;
  englishName: string;
  date: string;
  endDate: string;
  region: Region | null;
  country?: Country;
  district: string;
  venue: string;
  sport: "路跑";
  tags: string[];
  status: "scheduled" | "postponed" | "cancelled" | "completed";
  organizer: string;
  summary: string;
  highlights: string[];
  transport: string;
  announcement?: {
    kind: "postponed" | "cancelled" | "venue-change";
    summary: string;
    sourceId: string;
  };
  groups: RaceGroup[];
  enquiryLinks?: {
    id: string;
    title: string;
    url: string;
    description: string;
    sourceIds: string[];
  }[];
  charityEntry?: { available: boolean; officialUrl: string; individualClosesAt?: string };
  sourceUrl: string | null;
  updatedAt: string;
  verification: "demo" | "verified" | "pending";
  publication?: "draft" | "published";
  verifiedAt?: string;
  sources?: Source[];
  changes?: { date: string; note: string }[];
}
export interface Filters {
  q: string;
  family: boolean;
  youth: boolean;
  themed: boolean;
  month: string;
  from: string;
  to: string;
  distances: string[];
  min: string;
  max: string;
  countries: string[];
  regions: string[];
  sports: string[];
  statuses: RegistrationStatus[];
  channels: ChannelType[];
  view: "upcoming" | "all" | "past";
  sort: "date" | "deadline" | "recent" | "distance" | "distance-desc";
}
