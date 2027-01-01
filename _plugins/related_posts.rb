# frozen_string_literal: true
#
# _plugins/related_posts.rb — "Related Posts" that are about the same subject.
# Jekyll's own site.related_posts is only the list of the latest posts.
#
# Posts are ranked by the tags and categories they share with the current one.
# A rare tag says more than a common one, so each counts for log(1 + posts /
# posts that use it); a category counts for half. Ties go to the latest post,
# and the latest posts fill the list when too few share anything.
#
# Exposes page.related (layout: post). Config: theme_config.related_posts_count.
module InfopsRelated
  CATEGORY_WEIGHT = 0.5

  class Generator < Jekyll::Generator
    safe true
    priority :low

    def generate(site)
      theme = site.config["theme_config"] || {}
      return if theme["show_related_posts"] == false

      count  = (theme["related_posts_count"] || 3).to_i
      latest = site.posts.docs.sort_by { |post| [post.date, post.url] }.reverse
      terms  = latest.to_h { |post| [post, weights(post)] }
      usage  = terms.values.flat_map(&:keys).tally

      latest.each do |post|
        others = latest.reject { |other| other.equal?(post) }
        ranked = others.each_with_index.sort_by do |other, age|
          [-score(terms[post], terms[other], usage, latest.size), age]
        end
        post.data["related"] = ranked.first(count).map(&:first)
      end
    end

    private

    # "Pi-hole", "pi_hole" and "pihole" are the same subject
    def key(name)
      name.to_s.downcase.gsub(/[^\p{Alnum}]/, "")
    end

    def weights(post)
      categories = Array(post.data["categories"]).to_h { |name| [[:category, key(name)], CATEGORY_WEIGHT] }
      tags       = Array(post.data["tags"]).to_h { |name| [[:tag, key(name)], 1.0] }
      categories.merge(tags)
    end

    def score(mine, theirs, usage, total)
      (mine.keys & theirs.keys).sum { |term| mine[term] * Math.log(1 + total.fdiv(usage[term])) }
    end
  end
end
