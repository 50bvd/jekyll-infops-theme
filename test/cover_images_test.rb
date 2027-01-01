# frozen_string_literal: true

require_relative "helper"
require "rexml/document"

class CoverImagesTest < Minitest::Test
  include SiteHelper

  DARK = "assets/images/covers/2026-01-01-a-dark.svg"

  def cover(front = {}, covers = {})
    build({ "_posts/2026-01-01-a.md" => post(**front) }, "theme_config" => { "covers" => { "png" => false }.merge(covers) })
  end

  def test_both_styles_are_valid_svg
    %w[title keyword].each do |style|
      svg = output(cover({ title: "A <b> & \"c\"" }, "style" => style), DARK)
      assert_equal "svg", REXML::Document.new(svg).root.name
    end
  end

  def test_keyword_style_reads_the_tags
    svg = output(cover({ tags: %w[home-assistant dns mqtt] }, "style" => "keyword"), DARK)
    assert_includes svg, ">HOME ASSISTANT<"
    assert_includes svg, ">DNS · MQTT<"
  end

  def test_keyword_style_reads_the_post
    svg = output(cover({ cover_title: "Mine", cover_subtitle: "Sub", cover_color: "#123456" }, "style" => "keyword"), DARK)
    [">MINE<", ">Sub<", "#123456"].each { |text| assert_includes svg, text }
    refute_includes output(cover({ cover_color: "red\"/><x" }, "style" => "keyword"), DARK), "red"
  end

  def test_own_cover_is_kept
    site = build({ "_posts/2026-01-01-a.md" => post(image: "/me.png"), "me.png" => "x" })
    assert_equal "/me.png", site.posts.docs.first.data["cover"]
    refute File.exist?(File.join(site.dest, DARK))
  end

  def test_png_for_social_networks
    skip "rsvg-convert is not installed" unless InfopsCovers.rsvg?
    svg  = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="6"/>'
    site = build({ "_posts/2026-01-01-a.md" => post(image: "/me.svg"), "me.svg" => svg })
    data = site.posts.docs.first.data
    assert_equal ["/me.svg", "/assets/images/covers/2026-01-01-a.png"], data.values_at("cover", "image")
    [data["image"], site.config.dig("theme_config", "seo", "image")].each do |path|
      assert_equal "\x89PNG".b, File.binread(File.join(site.dest, path), 4)
    end
  end
end

class CategoryPagesTest < Minitest::Test
  include SiteHelper

  def test_one_page_per_category
    files = { "_posts/2026-01-01-a.md" => post(categories: ["Self Hosting"]) }
    assert_includes output(build(files), "categories/self-hosting/index.html"), "Self Hosting"
    off = build(files, "theme_config" => { "show_categories" => false })
    refute File.exist?(File.join(off.dest, "categories"))
  end
end
