-- Bucket privado para anexos fiscais, OS assinadas e comprovantes Pix (Fase 5)
-- Acesso público permanentemente desabilitado; leitura/escrita mediada por auth/service_role.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'erp-attachments',
  'erp-attachments',
  false,
  15728640,
  array[
    'application/pdf',
    'application/xml',
    'text/xml',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/avif'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "erp_attachments_authenticated_read" on storage.objects;
create policy "erp_attachments_authenticated_read"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'erp-attachments');

drop policy if exists "erp_attachments_authenticated_insert" on storage.objects;
create policy "erp_attachments_authenticated_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'erp-attachments');

drop policy if exists "erp_attachments_authenticated_delete" on storage.objects;
create policy "erp_attachments_authenticated_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'erp-attachments');
