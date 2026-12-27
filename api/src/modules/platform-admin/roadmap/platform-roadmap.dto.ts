import { IsIn, IsOptional, IsString } from 'class-validator';

const STATUSES = [
  'pending',
  'idea',
  'planned',
  'in_progress',
  'launched',
  'declined',
  'archived',
] as const;

/** Only the shape; the size rules (and the trim) are applied by the service, with a 422. */
export class CreatePlatformRoadmapItemDto {
  @IsIn(STATUSES) status!: (typeof STATUSES)[number];
  @IsString() titlePt!: string;
  @IsString() descriptionPt!: string;
  @IsOptional() @IsString() titleEn?: string | null;
  @IsOptional() @IsString() descriptionEn?: string | null;
}

export class UpdatePlatformRoadmapItemDto {
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  @IsOptional() @IsString() titlePt?: string;
  @IsOptional() @IsString() descriptionPt?: string;
  @IsOptional() @IsString() titleEn?: string | null;
  @IsOptional() @IsString() descriptionEn?: string | null;
}
