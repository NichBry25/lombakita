"use client";

import type { ReactNode } from "react";
import { Button, Icon } from "@/components/ui";
import { RepostCategoryCard } from "@/components/reposts/repost-category-card";
import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import { FieldError } from "@/components/reposts/repost-field-controls";
import { emptyCategory, type RepostCategoryValues } from "@/components/reposts/repost-form-values";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";

type RepostCategoriesSectionProps<T extends RepostCategoryValues> = {
  categories: T[];
  errors: RepostFieldErrors;
  today: string;
  // A card was added, removed or moved: errors filed under a position no longer point at the same card.
  onStructureChange: (categories: T[]) => void;
  onCategoryChange: (position: number, patch: Partial<RepostCategoryValues>) => void;
  kind?: "repost" | "hosted";
  locked?: boolean;
  newCategory?: () => T;
  extraFieldsOf?: (category: T, position: number) => ReactNode;
};

export function RepostCategoriesSection<T extends RepostCategoryValues = RepostCategoryValues>({
  categories,
  errors,
  today,
  onStructureChange,
  onCategoryChange,
  kind = "repost",
  locked = false,
  newCategory,
  extraFieldsOf,
}: RepostCategoriesSectionProps<T>) {
  const hosted = kind === "hosted";
  const isOnlyCabang = hosted && categories.length === 1;
  const headingId = hosted ? "hosted-categories-heading" : "repost-categories-heading";
  const addCategory = () =>
    onStructureChange([...categories, newCategory ? newCategory() : (emptyCategory() as T)]);
  const removeCategory = (position: number) =>
    onStructureChange(categories.filter((_, at) => at !== position));
  const moveCategory = (position: number, direction: -1 | 1) => {
    const target = position + direction;
    if (target < 0 || target >= categories.length) return;
    const reordered = [...categories];
    const moved = reordered[position];
    reordered[position] = reordered[target]!;
    reordered[target] = moved!;
    onStructureChange(reordered);
  };

  return (
    <section
      className="content-section stack-lg"
      aria-labelledby={isOnlyCabang ? undefined : headingId}
    >
      {isOnlyCabang ? null : (
        <>
          <div className="section-heading">
            <div>
              <h2 id={headingId}>Cabang lomba</h2>
            </div>
          </div>
          <p className="form-help">
            {hosted
              ? `Satu cabang untuk setiap lomba yang diikuti peserta, sebanyak-banyaknya ${MAX_REPOST_CATEGORIES}. Daftar cabang terkunci setelah lomba tayang.`
              : `Satu cabang untuk setiap lomba yang disebut di post, sebanyak-banyaknya ${MAX_REPOST_CATEGORIES}.`}
          </p>
        </>
      )}
      <FieldError errorKey="categories" errors={errors} />
      {categories.map((category, position) => (
        <RepostCategoryCard
          key={category.key}
          position={position}
          total={categories.length}
          category={category}
          errors={errors}
          today={today}
          onChange={(patch) => onCategoryChange(position, patch)}
          onRemove={() => removeCategory(position)}
          onMove={hosted ? undefined : (direction) => moveCategory(position, direction)}
          kind={kind}
          locked={locked}
          isOnlyCabang={isOnlyCabang}
          extraFields={extraFieldsOf?.(category, position)}
        />
      ))}
      {categories.length < MAX_REPOST_CATEGORIES && !locked ? (
        <div>
          <Button variant="outline" leadingIcon={<Icon name="plus" />} onClick={addCategory}>
            Tambah cabang
          </Button>
        </div>
      ) : null}
    </section>
  );
}
