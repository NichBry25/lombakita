/** Nilai kosong: a dash for the eye, the words Belum diisi for a screen reader. */
export function EmptyValue() {
  return (
    <>
      <span aria-hidden="true">-</span>
      <span className="sr-only">Belum diisi</span>
    </>
  );
}
