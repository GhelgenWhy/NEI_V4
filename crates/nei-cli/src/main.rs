fn main() {
    println!("nei-cli v{}", nei_core::core_version());
}

#[cfg(test)]
mod tests {
    #[test]
    fn cli_links_core() {
        assert!(!nei_core::core_version().is_empty());
    }
}
