import { notFound } from "next/navigation";
import { fetchDeploymentConfig } from "@/lib/deployment-config";

/** The setup requests exist only in the cloud: on a self-hosted instance the API has no such route. */
export default async function AdminImplementationsLayout({ children }: { children: React.ReactNode }) {
  const config = await fetchDeploymentConfig();
  if (config.deploymentMode !== "cloud") notFound();
  return children;
}
