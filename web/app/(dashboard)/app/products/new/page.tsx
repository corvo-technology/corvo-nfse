import { Suspense } from "react";
import { ProductFormScreen } from "@/components/products/product-form";

export default function NewProductPage() {
  return <Suspense><ProductFormScreen /></Suspense>;
}
