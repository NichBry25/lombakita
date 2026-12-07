"use client";

import { IconButton } from "@/components/ui";
import { useModal } from "@/components/ui/primitives";
import { FEE_RULE_FORM_ID, FeeRuleForm } from "./fee-rule-form";

export function NewFeeRuleButton() {
  const { openModal } = useModal();

  const openNewRuleModal = () => {
    openModal({
      title: "Buat aturan baru",
      wide: true,
      formId: FEE_RULE_FORM_ID,
      body: <FeeRuleForm />,
      actions: [{ label: "Batal" }, { label: "Simpan", variant: "primary" }],
    });
  };

  return (
    <IconButton icon="plus" variant="outline" label="Buat aturan baru" onClick={openNewRuleModal} />
  );
}
