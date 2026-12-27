"use client";

import { useEffect, useRef, useState } from "react";
import { focusFirstInvalidField } from "./invalid-fields";

// A refused submit moves focus to the first field it marks, after the render that marks it.
export const useFocusOnRefusedSubmit = () => {
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);
  const requestErrorFocus = () => setErrorFocusRequest((request) => request + 1);
  return { formRef, requestErrorFocus };
};
