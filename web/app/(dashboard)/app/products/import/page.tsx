import { Suspense } from "react";
import { ProductImport } from "@/components/products/product-import";

export default function ImportProductsPage() {
  return <Suspense><ProductImport /></Suspense>;
}
