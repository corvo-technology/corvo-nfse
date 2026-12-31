"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { ProductFormScreen } from "@/components/products/product-form";

export default function EditProductPage() {
  const { id } = useParams<{ id: string }>();
  return <Suspense><ProductFormScreen key={id} productId={id} /></Suspense>;
}
