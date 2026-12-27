// One lock for the scroll of the page, counted, because two holders that each saved and restored the
// overflow themselves would leave the page locked when the first of them let go first.
let holderCount = 0;
let overflowBeforeLock = "";

// Holds the page still until the returned function is called. Calling it again does nothing.
export function lockPageScroll(): () => void {
  if (holderCount === 0) {
    overflowBeforeLock = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  holderCount += 1;

  let isHeld = true;
  return () => {
    if (!isHeld) return;
    isHeld = false;
    holderCount -= 1;
    if (holderCount === 0) document.body.style.overflow = overflowBeforeLock;
  };
}
