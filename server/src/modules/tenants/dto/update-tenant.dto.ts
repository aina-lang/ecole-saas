import { IsString, IsOptional } from 'class-validator';

// Le statut et l'échéance n'en font pas partie : ils ne changent que par
// l'activation d'un code de licence. Avec forbidNonWhitelisted (main.ts),
// une requête qui tente de les envoyer est refusée.
export class UpdateTenantDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  logoUrl?: string;

  @IsOptional()
  @IsString()
  primaryColor?: string;
}
