import { IsString } from 'class-validator';

/**
 * Size and trim rules live in the service (they answer 422, not 400); here only the shape is checked.
 */
export class CreateRoadmapSuggestionDto {
  @IsString() title!: string;
  @IsString() description!: string;
}
