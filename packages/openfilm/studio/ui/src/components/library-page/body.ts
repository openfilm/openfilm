import * as React from 'react';

/** The scrolling part of the page in front (Frame), for a wall that draws only what is in sight. */
export const BodyContext = React.createContext<React.RefObject<HTMLDivElement | null>>({ current: null });
