"use client";
import { useParams } from "next/navigation";
import PostDetailView from "@/components/post/PostDetailView";

export default function PostDetailPage() {
  const params = useParams();
  const id = Number(params.id);
  return <PostDetailView postId={id} />;
}
