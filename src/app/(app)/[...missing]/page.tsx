import { notFound } from "next/navigation";

/** Unknown URLs inside the app render the in-shell "Page not found" screen. */
export default function Missing() {
  notFound();
}
