"use client";

import { useState } from "react";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Button, CheckboxField, FormInput } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { FEATURED_WORDS } from "@/lib/language/words/featured-words";

type FeaturedRowFormProps = {
  competitionId: string;
  initialIsFeatured: boolean;
  initialFeaturedOrder: number | null;
};

export function FeaturedRowForm({
  competitionId,
  initialIsFeatured,
  initialFeaturedOrder,
}: FeaturedRowFormProps) {
  const { addToast } = useToast();
  const language = useLanguage();
  const words = useWords(FEATURED_WORDS).form;
  const [isFeatured, setIsFeatured] = useState(initialIsFeatured);
  const [featuredOrder, setFeaturedOrder] = useState<string>(
    initialFeaturedOrder !== null ? String(initialFeaturedOrder) : "",
  );
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    const parsedOrder = featuredOrder.trim() === "" ? null : parseInt(featuredOrder.trim(), 10);

    if (featuredOrder.trim() !== "" && (isNaN(parsedOrder!) || !Number.isInteger(parsedOrder))) {
      addToast({ type: "error", message: words.orderMustBeWhole });
      setSaving(false);
      return;
    }

    try {
      const res = await fetch(`/api/platform-ops/competitions/${competitionId}/featured`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ isFeatured, featuredOrder: parsedOrder }),
      });
      const data = await res.json();
      if (!res.ok) {
        addToast({
          type: "error",
          message: errorMessageFor(data?.error?.code, words.refusals, words.fallback, language),
        });
        return;
      }
      setIsFeatured(data.isFeatured);
      setFeaturedOrder(data.featuredOrder !== null ? String(data.featuredOrder) : "");
      addToast({ type: "success", message: words.saved });
    } catch {
      addToast({ type: "error", message: words.networkFailed });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="featured-row-form">
      <CheckboxField checked={isFeatured} onChange={(e) => setIsFeatured(e.target.checked)}>
        {words.featuredLabel}
      </CheckboxField>
      <FormInput
        type="number"
        value={featuredOrder}
        onChange={(e) => setFeaturedOrder(e.target.value)}
        placeholder={words.orderPlaceholder}
        aria-label={words.orderName}
        className="featured-order-input"
      />
      <Button type="submit" variant="outline" loading={saving} size="sm">
        {words.saveButton}
      </Button>
    </form>
  );
}
