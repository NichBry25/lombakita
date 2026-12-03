"use client";

import { Button, Icon } from "@/components/ui";
import { RepostCategoryCard } from "@/components/reposts/repost-category-card";
import type { RepostFieldErrors } from "@/components/reposts/repost-field-controls";
import { FieldError } from "@/components/reposts/repost-field-controls";
import { emptyCategory, type RepostCategoryValues } from "@/components/reposts/repost-form-values";
import { MAX_REPOST_CATEGORIES } from "@/lib/reposts/repost-limits";

type RepostCategoriesSectionProps = {
  categories: RepostCategoryValues[];
  errors: RepostFieldErrors;
  today: string;
  // A card was added, removed or moved: errors filed under a position no longer point at the same card.
  onStructureChange: (categories: RepostCategoryValues[]) => void;
  onCategoryChange: (position: number, patch: Partial<RepostCategoryValues>) => void;
};

export function RepostCategoriesSection({
  categories,
  errors,
  today,
  onStructureChange,
  onCategoryChange,
}: RepostCategoriesSectionProps) {
  const addCategory = () => onStructureChange([...categories, emptyCategory()]);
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
    <section className="content-section stack-lg" aria-labelledby="repost-categories-heading">
      <div className="section-heading">
        <div>
          <h2 id="repost-categories-heading">Cabang lomba</h2>
        </div>
      </div>
      <p className="form-help">
        Satu cabang untuk setiap lomba yang disebut di post, sebanyak-banyaknya{" "}
        {MAX_REPOST_CATEGORIES}.
      </p>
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
          onMove={(direction) => moveCategory(position, direction)}
        />
      ))}
      {categories.length < MAX_REPOST_CATEGORIES ? (
        <div>
          <Button variant="outline" leadingIcon={<Icon name="plus" />} onClick={addCategory}>
            Tambah cabang
          </Button>
        </div>
      ) : null}
    </section>
  );
}
