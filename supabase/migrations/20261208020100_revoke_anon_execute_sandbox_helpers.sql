-- Garante que anon não chama helpers SECURITY DEFINER via /rest/v1/rpc.
revoke all on function public.is_superadmin_email() from public, anon;
revoke all on function public.can_view_authored_row(uuid) from public, anon;
revoke all on function public.usuario_is_oculto(uuid) from public, anon, authenticated;

grant execute on function public.is_superadmin_email() to authenticated;
grant execute on function public.can_view_authored_row(uuid) to authenticated;
