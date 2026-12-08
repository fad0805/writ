"use client";
import { useParams } from "next/navigation";
import ProfileView from "@/components/profile/ProfileView";

export default function ProfilePage() {
  const params = useParams();
  const username = params.username as string;
  return <ProfileView username={username} />;
}
