// A prize list in sort order: its total is the cash of every prize, and its first prize is the
// cash of the prize the organizer put first. Neither is typed by the organizer.
export const prizeListTotals = (
  prizes: readonly { cashAmount: string | null }[],
): { totalAmount: number | null; firstAmount: number | null } => {
  const cashAmounts = prizes
    .map((prize) => prize.cashAmount)
    .filter((cashAmount): cashAmount is string => cashAmount !== null)
    .map((cashAmount) => Number.parseFloat(cashAmount));
  const sum = cashAmounts.reduce((total, amount) => total + amount, 0);
  const totalAmount = sum > 0 ? sum : null;

  const firstCash = prizes[0]?.cashAmount ?? null;
  const firstNumber = firstCash === null ? null : Number.parseFloat(firstCash);
  const firstAmount = firstNumber !== null && firstNumber > 0 ? firstNumber : null;

  return { totalAmount, firstAmount };
};
