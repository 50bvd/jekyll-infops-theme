# frozen_string_literal: true

require_relative "helper"

class RelatedPostsTest < Minitest::Test
  include SiteHelper

  POSTS = {
    "dns"     => { tags: %w[Pi-hole dns], categories: ["Network"] },
    "pihole"  => { tags: %w[pihole docker] },
    "proxmox" => { tags: %w[proxmox docker] },
    "backup"  => { tags: %w[proxmox backup docker] },
    "other"   => { tags: %w[misc] }
  }.freeze

  def related(name, config = {})
    files = POSTS.each_with_index.to_h do |(title, front), day|
      ["_posts/2026-01-0#{day + 1}-#{title}.md", post(title: title, **front)]
    end
    site = build(files, "theme_config" => config)
    site.posts.docs.find { |doc| doc.data["title"] == name }.data["related"]&.map { |doc| doc.data["title"] }
  end

  def test_spelling_of_the_tags_does_not_matter
    assert_equal "pihole", related("dns").first
  end

  # "old" shares a rare tag, the others a common one: only its rarity puts it first
  def test_a_rare_tag_counts_more_than_a_common_one
    tags  = { "old" => %w[rare], "new" => %w[common], "newer" => %w[common], "me" => %w[common rare] }
    files = tags.each_with_index.to_h { |(name, list), day| ["_posts/2026-01-0#{day + 1}-#{name}.md", post(title: name, tags: list)] }
    me    = build(files).posts.docs.last
    assert_equal %w[old newer new], me.data["related"].map { |doc| doc.data["title"] }
  end

  def test_never_itself_and_completed_with_the_latest
    assert_equal %w[backup proxmox pihole], related("other")
  end

  def test_settings
    assert_equal 1, related("dns", "related_posts_count" => 1).size
    assert_nil related("dns", "show_related_posts" => false)
  end
end
