"use client";

import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

let isRegistered = false;

export function registerGsap() {
  if (typeof window === "undefined") return;
  if (!isRegistered) {
    gsap.registerPlugin(ScrollTrigger);
    gsap.config({ nullTargetWarn: false });
    isRegistered = true;
  }
}

export { gsap, ScrollTrigger };
