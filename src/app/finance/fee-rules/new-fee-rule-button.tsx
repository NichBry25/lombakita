"use client";

import { useWords } from "@/components/language/use-words";
import { IconButton } from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
import { FEE_RULE_WORDS } from "@/lib/language/words/fee-rule-words";
import { FEE_RULE_FORM_ID, FeeRuleForm } from "./fee-rule-form";

export function NewFeeRuleButton() {
  const { openModal } = useModal();
  const words = useWords(FEE_RULE_WORDS).newRule;

  const openNewRuleModal = () => {
    openModal({
      title: words.title,
      wide: true,
      formId: FEE_RULE_FORM_ID,
      body: <FeeRuleForm />,
      actions: [{ label: words.cancel }, { label: words.save, variant: "primary" }],
    });
  };

  return <IconButton icon="plus" variant="fill" label={words.title} onClick={openNewRuleModal} />;
}
