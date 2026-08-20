import React from 'react';

// Browser inputs use the platform keyboard directly.
export function AppKeyboardProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}