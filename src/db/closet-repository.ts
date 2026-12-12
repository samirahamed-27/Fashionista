import { UserHashSchema } from "../types/wardrobe.js";
import type {
  CandidateClosetItem,
  CandidateItemQuery,
  ClosetItemMetadata,
  ClosetItemRecord,
  ClosetRepository,
  GarmentCategory,
  NewClosetItem,
  NewConversationTurn,
  NewOutfitLog,
  OutfitLogRecord,
  SelectedOutfitItemSnapshot,
  SwapOption,
  UpdateOutfitSwapInput,
  WeatherContext,
} from "../types/wardrobe.js";
import { formatPgVector, parsePgVector, type TransactionPool } from "./pool.js";

export interface BuiltSqlQuery {
  text: string;
  values: unknown[];
}

/**
 * Build the parameterized hybrid vector + metadata SQL query for candidate closet items.
 * Always scopes strictly by `user_hash = $1` and ranks by cosine distance `embedding <=> $2::vector`.
 */
export function buildCandidateItemsQuery(query: CandidateItemQuery): BuiltSqlQuery {
  const userHash = UserHashSchema.parse(query.userHash);
  const vectorLiteral = formatPgVector(query.occasionEmbedding);
  const limit = Math.max(1, Math.min(100, query.limit ?? 20));

  const values: unknown[] = [userHash, vectorLiteral];
  const conditions: string[] = ["user_hash = $1"];

  if (query.formalityRange) {
    const [minFormality, maxFormality] = query.formalityRange;
    const minIdx = values.push(minFormality);
    const maxIdx = values.push(maxFormality);
    conditions.push(`formality BETWEEN $${minIdx} AND $${maxIdx}`);
  }

  if (query.weatherTag && query.weatherTag.trim()) {
    const weatherIdx = values.push(query.weatherTag.trim().toLowerCase());
    conditions.push(`$${weatherIdx} = ANY(weather_tags)`);
  }

  if (
    typeof query.excludeRecentlyWornDays === "number" &&
    query.excludeRecentlyWornDays > 0
  ) {
    const daysIdx = values.push(query.excludeRecentlyWornDays);
    conditions.push(
      `(last_worn_at IS NULL OR last_worn_at < now() - ($${daysIdx}::int * interval '1 day'))`,
    );
  }

  const limitIdx = values.push(limit);

  const text = [
    "SELECT",
    "  id,",
    "  user_hash,",
    "  source_image_url,",
    "  cutout_image_url,",
    "  category,",
    "  formality,",
    "  weather_tags,",
    "  metadata,",
    "  search_text,",
    "  embedding::text AS embedding,",
    "  visual_embedding::text AS visual_embedding,",
    "  wear_count,",
    "  last_worn_at,",
    "  created_at,",
    "  (embedding <=> $2::vector) AS distance",
    "FROM closet_items",
    `WHERE ${conditions.join(" AND ")}`,
    "ORDER BY embedding <=> $2::vector ASC",
    `LIMIT $${limitIdx}`,
  ].join("\n");

  return { text, values };
}

interface RawClosetItemRow {
  id: string;
  user_hash: string;
  source_image_url: string;
  cutout_image_url: string;
  category: GarmentCategory;
  formality: number;
  weather_tags: string[];
  metadata: ClosetItemMetadata;
  search_text: string;
  embedding: unknown;
  visual_embedding: unknown;
  wear_count: number;
  last_worn_at: Date | string | null;
  created_at: Date | string;
  distance?: number | string;
}

interface RawOutfitLogRow {
  id: string;
  user_hash: string;
  occasion_text: string;
  weather_context: WeatherContext;
  item_ids: string[];
  selected_items: SelectedOutfitItemSnapshot[];
  swap_options: SwapOption[];
  card_image_url: string | null;
  accepted: boolean | null;
  created_at: Date | string;
}

function mapClosetRow(row: RawClosetItemRow): ClosetItemRecord {
  return {
    id: row.id,
    userHash: row.user_hash,
    sourceImageUrl: row.source_image_url,
    cutoutImageUrl: row.cutout_image_url,
    category: row.category,
    formality: Number(row.formality),
    weatherTags: Array.isArray(row.weather_tags) ? row.weather_tags : [],
    metadata: row.metadata,
    searchText: row.search_text,
    embedding: parsePgVector(row.embedding),
    visualEmbedding: row.visual_embedding ? parsePgVector(row.visual_embedding) : null,
    wearCount: Number(row.wear_count ?? 0),
    lastWornAt: row.last_worn_at ? new Date(row.last_worn_at) : null,
    createdAt: new Date(row.created_at),
  };
}

function mapOutfitLogRow(row: RawOutfitLogRow): OutfitLogRecord {
  return {
    id: row.id,
    userHash: row.user_hash,
    occasionText: row.occasion_text,
    weatherContext: row.weather_context ?? {},
    itemIds: row.item_ids ?? [],
    selectedItems: Array.isArray(row.selected_items) ? row.selected_items : [],
    swapOptions: Array.isArray(row.swap_options) ? row.swap_options : [],
    cardImageUrl: row.card_image_url ?? null,
    accepted: row.accepted,
    createdAt: new Date(row.created_at),
  };
}

export class PgClosetRepository implements ClosetRepository {
  private readonly pool: TransactionPool;

  constructor(pool: TransactionPool) {
    this.pool = pool;
  }

  async insertItemsTransactionally(items: NewClosetItem[]): Promise<ClosetItemRecord[]> {
    if (items.length === 0) return [];

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const inserted: ClosetItemRecord[] = [];

      const sql = `
        INSERT INTO closet_items (
          user_hash,
          source_image_url,
          cutout_image_url,
          category,
          formality,
          weather_tags,
          metadata,
          search_text,
          embedding,
          visual_embedding
        )
        VALUES ($1, $2, $3, $4, $5, $6::text[], $7::jsonb, $8, $9::vector, $10::vector)
        RETURNING
          id,
          user_hash,
          source_image_url,
          cutout_image_url,
          category,
          formality,
          weather_tags,
          metadata,
          search_text,
          embedding::text AS embedding,
          visual_embedding::text AS visual_embedding,
          wear_count,
          last_worn_at,
          created_at
      `;

      for (const item of items) {
        const userHash = UserHashSchema.parse(item.userHash);
        const embeddingStr = formatPgVector(item.embedding);
        const visualStr = item.visualEmbedding ? formatPgVector(item.visualEmbedding) : null;

        const res = await client.query<RawClosetItemRow>(sql, [
          userHash,
          item.sourceImageUrl,
          item.cutoutImageUrl,
          item.category,
          item.formality,
          item.weatherTags.map((t) => t.trim().toLowerCase()),
          JSON.stringify(item.metadata),
          item.searchText,
          embeddingStr,
          visualStr,
        ]);

        const row = res.rows[0];
        if (!row) {
          throw new Error("INSERT INTO closet_items did not return a row");
        }
        inserted.push(mapClosetRow(row));
      }

      await client.query("COMMIT");
      return inserted;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async findCandidateItems(query: CandidateItemQuery): Promise<CandidateClosetItem[]> {
    const built = buildCandidateItemsQuery(query);
    const res = await this.pool.query<RawClosetItemRow>(built.text, built.values);
    return res.rows.map((row) => ({
      ...mapClosetRow(row),
      distance: Number(row.distance ?? 0),
    }));
  }

  async logOutfit(log: NewOutfitLog): Promise<OutfitLogRecord> {
    const userHash = UserHashSchema.parse(log.userHash);
    const res = await this.pool.query<RawOutfitLogRow>(
      `
      INSERT INTO outfit_logs (
        user_hash,
        occasion_text,
        weather_context,
        item_ids,
        selected_items,
        swap_options,
        card_image_url,
        accepted
      )
      VALUES ($1, $2, $3::jsonb, $4::uuid[], $5::jsonb, $6::jsonb, $7, $8)
      RETURNING
        id,
        user_hash,
        occasion_text,
        weather_context,
        item_ids,
        selected_items,
        swap_options,
        card_image_url,
        accepted,
        created_at
      `,
      [
        userHash,
        log.occasionText,
        JSON.stringify(log.weatherContext ?? {}),
        log.itemIds,
        JSON.stringify(log.selectedItems ?? []),
        JSON.stringify(log.swapOptions ?? []),
        log.cardImageUrl ?? null,
        log.accepted ?? null,
      ],
    );

    const row = res.rows[0];
    if (!row) {
      throw new Error("INSERT INTO outfit_logs did not return a row");
    }

    return mapOutfitLogRow(row);
  }

  async getLatestOutfitLog(userHash: string): Promise<OutfitLogRecord | null> {
    const validHash = UserHashSchema.parse(userHash);
    const res = await this.pool.query<RawOutfitLogRow>(
      `
      SELECT
        id,
        user_hash,
        occasion_text,
        weather_context,
        item_ids,
        selected_items,
        swap_options,
        card_image_url,
        accepted,
        created_at
      FROM outfit_logs
      WHERE user_hash = $1
      ORDER BY created_at DESC
      LIMIT 1
      `,
      [validHash],
    );
    const row = res.rows[0];
    return row ? mapOutfitLogRow(row) : null;
  }

  async updateOutfitLogSwap(input: UpdateOutfitSwapInput): Promise<OutfitLogRecord> {
    const validHash = UserHashSchema.parse(input.userHash);
    const res = await this.pool.query<RawOutfitLogRow>(
      `
      UPDATE outfit_logs
      SET
        item_ids = $3::uuid[],
        selected_items = $4::jsonb,
        swap_options = $5::jsonb,
        card_image_url = $6
      WHERE id = $1::uuid AND user_hash = $2
      RETURNING
        id,
        user_hash,
        occasion_text,
        weather_context,
        item_ids,
        selected_items,
        swap_options,
        card_image_url,
        accepted,
        created_at
      `,
      [
        input.outfitLogId,
        validHash,
        input.itemIds,
        JSON.stringify(input.selectedItems),
        JSON.stringify(input.swapOptions),
        input.cardImageUrl,
      ],
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error(`Outfit log ${input.outfitLogId} not found for user`);
    }
    return mapOutfitLogRow(row);
  }

  async updateOutfitCardUrl(
    outfitLogId: string,
    userHash: string,
    cardImageUrl: string,
  ): Promise<void> {
    const validHash = UserHashSchema.parse(userHash);
    await this.pool.query(
      `UPDATE outfit_logs SET card_image_url = $3 WHERE id = $1::uuid AND user_hash = $2`,
      [outfitLogId, validHash, cardImageUrl],
    );
  }

  async markOutfitWorn(params: {
    outfitLogId: string;
    userHash: string;
    itemIds: string[];
  }): Promise<void> {
    const validHash = UserHashSchema.parse(params.userHash);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE outfit_logs SET accepted = true WHERE id = $1::uuid AND user_hash = $2`,
        [params.outfitLogId, validHash],
      );
      if (params.itemIds.length > 0) {
        await client.query(
          `
          UPDATE closet_items
          SET
            wear_count = wear_count + 1,
            last_worn_at = now()
          WHERE user_hash = $1 AND id = ANY($2::uuid[])
          `,
          [validHash, params.itemIds],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async getItemsByIds(userHash: string, itemIds: string[]): Promise<ClosetItemRecord[]> {
    const validHash = UserHashSchema.parse(userHash);
    if (itemIds.length === 0) return [];
    const res = await this.pool.query<RawClosetItemRow>(
      `
      SELECT
        id,
        user_hash,
        source_image_url,
        cutout_image_url,
        category,
        formality,
        weather_tags,
        metadata,
        search_text,
        embedding::text AS embedding,
        visual_embedding::text AS visual_embedding,
        wear_count,
        last_worn_at,
        created_at
      FROM closet_items
      WHERE user_hash = $1 AND id = ANY($2::uuid[])
      `,
      [validHash, itemIds],
    );
    return res.rows.map(mapClosetRow);
  }

  async logConversationTurn(turn: NewConversationTurn): Promise<void> {
    const userHash = UserHashSchema.parse(turn.userHash);
    await this.pool.query(
      `
      INSERT INTO conversation_turns (
        user_hash,
        direction,
        redacted_text,
        media_count,
        latency_ms
      )
      VALUES ($1, $2, $3, $4, $5)
      `,
      [
        userHash,
        turn.direction,
        turn.redactedText,
        turn.mediaCount ?? 0,
        turn.latencyMs ?? 0,
      ],
    );
  }
}
